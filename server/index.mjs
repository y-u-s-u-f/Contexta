import 'dotenv/config'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import express from 'express'
import { runExchange, MODELS } from './pipeline.mjs'
import { suggestReplies } from './suggest.mjs'
import { generateTitle } from './title.mjs'
import { buildVisitSummary } from './handout.mjs'
import { transcribe, synthesizeSpeech } from './openrouter.mjs'
import { SUPPORTED, whisperCode, ttsVoiceFor } from './languages.mjs'

const LOG_DIR = path.join(fileURLToPath(new URL('.', import.meta.url)), '..', 'logs')
const LOG_FILE = path.join(LOG_DIR, 'exchanges.jsonl')
const CONFIDENCE_THRESHOLD = 90 // must match src/lib/types.ts

function appendLog(record) {
  try {
    fs.mkdirSync(LOG_DIR, { recursive: true })
    fs.appendFileSync(LOG_FILE, JSON.stringify(record) + '\n')
  } catch (err) {
    console.warn('[audit]', err)
  }
}

const TTS_PCM_RATE = 24000 // Gemini TTS pcm is 16-bit mono @ 24kHz

// Wrap raw 16-bit mono PCM in a minimal WAV header so the browser can play it directly.
function pcmToWav(pcm, rate) {
  const header = Buffer.alloc(44)
  header.write('RIFF', 0)
  header.writeUInt32LE(36 + pcm.length, 4)
  header.write('WAVE', 8)
  header.write('fmt ', 12)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20) // PCM
  header.writeUInt16LE(1, 22) // mono
  header.writeUInt32LE(rate, 24)
  header.writeUInt32LE(rate * 2, 28) // byte rate
  header.writeUInt16LE(2, 32) // block align
  header.writeUInt16LE(16, 34) // bits per sample
  header.write('data', 36)
  header.writeUInt32LE(pcm.length, 40)
  return Buffer.concat([header, pcm])
}

const app = express()

// Conversation persistence is registered BEFORE the global 1mb express.json below
// so its route-scoped 5mb parser handles full-conversation autosaves; those
// requests are fully served by this router and never fall through to the smaller
// global limit. Guarded like escalations: a DB failure disables persistence
// without taking down the translate pipeline.
try {
  const { registerConversationRoutes } = await import('./conversations.mjs')
  registerConversationRoutes(app)
} catch (err) {
  console.error('[conversations] failed to initialize — feature disabled:', err)
}

// Text-only JSON payloads (translate/suggest/actions). Audio no longer travels as
// base64 JSON — it POSTs as raw binary to /api/transcribe — so this stays small.
app.use(express.json({ limit: '1mb' }))

// In production (single-service deploy, e.g. Render) the built frontend is
// served from this same Express process so the SPA and API share one origin.
// dev keeps using Vite on a separate port (this block is a no-op there).
const DIST_DIR = path.join(fileURLToPath(new URL('.', import.meta.url)), '..', 'dist')
const SERVE_STATIC = process.env.NODE_ENV === 'production' && fs.existsSync(DIST_DIR)
if (SERVE_STATIC) {
  app.use(express.static(DIST_DIR))
}

app.get('/api/health', (_req, res) => {
  res.json({ ok: Boolean(process.env.OPENROUTER_API_KEY), models: MODELS })
})

function sanitizeContext(context) {
  if (!Array.isArray(context)) return []
  return context
    .filter(
      (c) =>
        c &&
        (c.speaker === 'clinician' || c.speaker === 'patient') &&
        SUPPORTED.has(c.sourceLang) &&
        typeof c.original === 'string' &&
        c.original.trim(),
    )
    .slice(-6)
    .map((c) => ({ speaker: c.speaker, sourceLang: c.sourceLang, original: c.original.slice(0, 2000) }))
}

function sanitizeHistory(history) {
  if (!Array.isArray(history)) return []
  return history
    .filter(
      (h) =>
        h &&
        (h.speaker === 'clinician' || h.speaker === 'patient') &&
        SUPPORTED.has(h.lang) &&
        typeof h.text === 'string' &&
        h.text.trim(),
    )
    .slice(-8)
    .map((h) => ({ speaker: h.speaker, lang: h.lang, text: h.text.slice(0, 2000) }))
}

// Same filtering as sanitizeHistory but with a much larger window: a visit summary must see
// the WHOLE consultation, because an instruction given early ("start the ointment tonight")
// is exactly the kind of thing an 8-turn tail would silently drop off the printed sheet.
// Kept as a separate function rather than parameterising sanitizeHistory, which /api/suggest
// depends on at its current default.
function sanitizeTranscript(history, max = 40) {
  if (!Array.isArray(history)) return []
  return history
    .filter(
      (h) =>
        h &&
        (h.speaker === 'clinician' || h.speaker === 'patient') &&
        SUPPORTED.has(h.lang) &&
        typeof h.text === 'string' &&
        h.text.trim(),
    )
    .slice(-max)
    .map((h) => ({ speaker: h.speaker, lang: h.lang, text: h.text.slice(0, 2000) }))
}

app.post('/api/translate', async (req, res) => {
  const { text, sourceLang, targetLang, mode, context, specialty, id: exchangeId } = req.body ?? {}
  if (
    typeof text !== 'string' ||
    !text.trim() ||
    text.length > 4000 ||
    !SUPPORTED.has(sourceLang) ||
    !SUPPORTED.has(targetLang) ||
    sourceLang === targetLang
  ) {
    return res.status(400).json({ error: 'Invalid translation request.' })
  }
  if (!process.env.OPENROUTER_API_KEY) {
    return res.status(500).json({ error: 'OPENROUTER_API_KEY is not configured.' })
  }

  res.setHeader('Content-Type', 'text/event-stream')
  res.setHeader('Cache-Control', 'no-cache')
  res.setHeader('Connection', 'keep-alive')
  res.flushHeaders()

  // Capture pipeline output for audit logging without touching pipeline.mjs.
  const auditData = { translation: '', backTranslation: '', score: null, issues: [], summary: '', hadError: false }
  const send = (event, data) => {
    if (!res.writableEnded) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
    if (event === 'translation') auditData.translation = data.text ?? ''
    else if (event === 'backtranslation') auditData.backTranslation = data.text ?? ''
    else if (event === 'verdict') { auditData.score = data.score ?? null; auditData.issues = data.issues ?? []; auditData.summary = data.summary ?? '' }
    else if (event === 'error') auditData.hadError = true
  }

  // Stop paying for model calls the moment the client goes away.
  const controller = new AbortController()
  res.on('close', () => controller.abort())

  const normalizedMode = mode === 'direct' ? 'direct' : 'refined'
  try {
    await runExchange({
      text: text.trim(),
      sourceLang,
      targetLang,
      mode: normalizedMode,
      context: sanitizeContext(context),
      specialty: typeof specialty === 'string' ? specialty : undefined,
      send,
      signal: controller.signal,
    })
    send('done', {})
    appendLog({
      id: exchangeId ?? null,
      ts: new Date().toISOString(),
      sourceLang,
      targetLang,
      mode: normalizedMode,
      original: text.trim(),
      translation: auditData.translation,
      backTranslation: auditData.backTranslation,
      score: auditData.score,
      issues: auditData.issues,
      summary: auditData.summary,
      status: auditData.hadError ? 'error' : (auditData.score !== null && auditData.score >= CONFIDENCE_THRESHOLD ? 'auto' : 'needs_confirmation'),
      overrideAction: null,
    })
  } catch (err) {
    if (controller.signal.aborted) {
      console.log('[pipeline] client disconnected — aborted')
    } else {
      console.error('[pipeline]', err)
      send('error', { message: err instanceof Error ? err.message : 'The translation pipeline failed.' })
      appendLog({
        id: exchangeId ?? null,
        ts: new Date().toISOString(),
        sourceLang,
        targetLang,
        mode: normalizedMode,
        original: text.trim(),
        translation: auditData.translation,
        backTranslation: auditData.backTranslation,
        score: null,
        issues: [],
        summary: '',
        status: 'error',
        overrideAction: null,
      })
    }
  } finally {
    res.end()
  }
})

app.post('/api/exchange-action', (req, res) => {
  const { id, action } = req.body ?? {}
  if (typeof id !== 'string' || !id || (action !== 'confirmed' && action !== 'rejected')) {
    return res.status(400).json({ error: 'Invalid action request.' })
  }
  appendLog({ id, ts: new Date().toISOString(), type: 'override', action })
  res.json({ ok: true })
})

app.post('/api/suggest', async (req, res) => {
  const { history, forSpeaker, lang } = req.body ?? {}
  if (
    (forSpeaker !== 'clinician' && forSpeaker !== 'patient') ||
    !SUPPORTED.has(lang) ||
    (history !== undefined && !Array.isArray(history))
  ) {
    return res.status(400).json({ error: 'Invalid suggestion request.' })
  }
  if (!process.env.OPENROUTER_API_KEY) {
    return res.status(500).json({ error: 'OPENROUTER_API_KEY is not configured.' })
  }

  const controller = new AbortController()
  res.on('close', () => controller.abort())

  try {
    const suggestions = await suggestReplies({
      history: sanitizeHistory(history),
      forSpeaker,
      lang,
      signal: controller.signal,
    })
    res.json({ suggestions })
  } catch (err) {
    if (controller.signal.aborted) {
      console.log('[suggest] client disconnected — aborted')
    } else {
      console.error('[suggest]', err)
      res.status(502).json({ error: err instanceof Error ? err.message : 'Suggestion generation failed.' })
    }
  }
})

// Auto-generated clinical title for a saved consultation. Returns { title: null } rather than
// erroring when the transcript is too thin or the candidate trips the PHI guard — the client
// calls this fire-and-forget and simply keeps whatever title it already has.
app.post('/api/conversation-title', async (req, res) => {
  const { history, lang } = req.body ?? {}
  if (!SUPPORTED.has(lang) || (history !== undefined && !Array.isArray(history))) {
    return res.status(400).json({ error: 'Invalid title request.' })
  }
  if (!process.env.OPENROUTER_API_KEY) {
    return res.status(500).json({ error: 'OPENROUTER_API_KEY is not configured.' })
  }

  const controller = new AbortController()
  res.on('close', () => controller.abort())

  try {
    const title = await generateTitle({
      history: sanitizeHistory(history),
      lang,
      signal: controller.signal,
    })
    res.json({ title })
  } catch (err) {
    if (controller.signal.aborted) {
      console.log('[title] client disconnected — aborted')
    } else if (err?.timeout) {
      console.error('[title] timed out', err)
      res.status(504).json({ error: 'Title generation timed out. Please try again.' })
    } else {
      console.error('[title]', err)
      res.status(502).json({ error: err instanceof Error ? err.message : 'Title generation failed.' })
    }
  }
})

// Printable bilingual visit summary. Persists nothing, but it does accept and forward a full
// transcript, so it inherits the unauthenticated-API caveat documented in conversations.mjs.
// Slow by construction: up to 12 extracted lines × 3 model calls at concurrency 4 (~15-25s).
// A single blocking POST is deliberate — the clinician must review the whole sheet before
// printing anyway, so there is nothing useful to do with partial results.
app.post('/api/visit-summary', async (req, res) => {
  const { transcript, clinicianLang, patientLang, specialty } = req.body ?? {}
  if (
    !Array.isArray(transcript) ||
    !SUPPORTED.has(clinicianLang) ||
    !SUPPORTED.has(patientLang) ||
    clinicianLang === patientLang
  ) {
    return res.status(400).json({ error: 'Invalid visit summary request.' })
  }
  if (!process.env.OPENROUTER_API_KEY) {
    return res.status(500).json({ error: 'OPENROUTER_API_KEY is not configured.' })
  }

  const controller = new AbortController()
  res.on('close', () => controller.abort())

  try {
    const summary = await buildVisitSummary({
      transcript: sanitizeTranscript(transcript),
      clinicianLang,
      patientLang,
      specialty: typeof specialty === 'string' ? specialty : undefined,
      signal: controller.signal,
    })
    res.json(summary)
  } catch (err) {
    if (controller.signal.aborted) {
      console.log('[visit-summary] client disconnected — aborted')
    } else if (err?.timeout) {
      console.error('[visit-summary] timed out', err)
      res.status(504).json({ error: 'Visit summary timed out. Please try again.' })
    } else {
      console.error('[visit-summary]', err)
      res.status(502).json({ error: err instanceof Error ? err.message : 'Visit summary generation failed.' })
    }
  }
})

const STT_FORMATS = ['webm', 'ogg', 'mp3', 'wav', 'm4a', 'flac', 'aac']

// Audio arrives as a raw binary body (audio/*) with metadata in query params. The client
// downsamples to 16kHz mono WAV first, so bodies are small; the base64 leg OpenRouter
// requires happens here, server-side, on the buffer we receive.
app.post('/api/transcribe', express.raw({ type: 'audio/*', limit: '10mb' }), async (req, res) => {
  const format = req.query.format
  const lang = req.query.lang
  // detect=1 means "the caller does NOT know who is speaking" (ambient capture): send no
  // forced language and report back whatever the model detected. Forcing the wrong language
  // is a silent failure — Whisper emits garbled pseudo-text rather than erroring, and that
  // text then travels downstream tagged with the language we wrongly asserted. Guessing is
  // worse than not knowing, so on this path `lang` is optional and simply ignored.
  const detect = req.query.detect === '1'
  const audio = req.body
  if (
    !Buffer.isBuffer(audio) ||
    audio.length === 0 ||
    typeof format !== 'string' ||
    !STT_FORMATS.includes(format) ||
    (!detect && !SUPPORTED.has(lang))
  ) {
    return res.status(400).json({ error: 'Invalid transcription request.' })
  }
  if (!process.env.OPENROUTER_API_KEY) {
    return res.status(500).json({ error: 'OPENROUTER_API_KEY is not configured.' })
  }

  const controller = new AbortController()
  res.on('close', () => controller.abort())

  try {
    const { text, detectedLang } = await transcribe({
      model: MODELS.stt,
      audioBase64: audio.toString('base64'),
      format,
      language: detect ? undefined : whisperCode(lang),
      signal: controller.signal,
    })
    // detectedLang rides along on the legacy path too — harmless there, and it keeps one
    // response shape. It is frequently null: see the note on transcribe() in openrouter.mjs.
    res.json({ text, detectedLang })
  } catch (err) {
    if (controller.signal.aborted) {
      console.log('[transcribe] client disconnected — aborted')
    } else if (err?.timeout) {
      console.error('[transcribe] timed out', err)
      res.status(504).json({ error: 'Transcription timed out. Please try again.' })
    } else {
      console.error('[transcribe]', err)
      res.status(502).json({ error: err instanceof Error ? err.message : 'Transcription failed.' })
    }
  }
})

app.post('/api/tts', async (req, res) => {
  const { text, lang } = req.body ?? {}
  if (
    typeof text !== 'string' ||
    !text.trim() ||
    text.length > 2000 ||
    (lang !== undefined && !SUPPORTED.has(lang))
  ) {
    return res.status(400).json({ error: 'Invalid speech request.' })
  }
  if (!process.env.OPENROUTER_API_KEY) {
    return res.status(500).json({ error: 'OPENROUTER_API_KEY is not configured.' })
  }

  const controller = new AbortController()
  res.on('close', () => controller.abort())

  try {
    const pcm = await synthesizeSpeech({
      model: MODELS.tts,
      input: text.trim(),
      voice: ttsVoiceFor(lang, MODELS.ttsVoice),
      signal: controller.signal,
    })
    res.setHeader('Content-Type', 'audio/wav')
    res.setHeader('Cache-Control', 'no-store')
    res.send(pcmToWav(pcm, TTS_PCM_RATE))
  } catch (err) {
    if (controller.signal.aborted) {
      console.log('[tts] client disconnected — aborted')
    } else if (err?.timeout) {
      console.error('[tts] timed out', err)
      res.status(504).json({ error: 'Speech synthesis timed out. Please try again.' })
    } else {
      console.error('[tts]', err)
      res.status(502).json({ error: err instanceof Error ? err.message : 'Speech synthesis failed.' })
    }
  }
})

// Human-translator escalation is optional: a db failure disables it, never the translate pipeline.
try {
  const { registerEscalationRoutes } = await import('./escalations.mjs')
  registerEscalationRoutes(app)
} catch (err) {
  console.error('[escalations] failed to initialize — feature disabled:', err)
}

// SPA fallback: any non-API GET returns index.html so client-side routing works.
// Registered last (after all /api routes) and only when serving the built app.
if (SERVE_STATIC) {
  app.get(/^(?!\/api\/).*/, (_req, res) => {
    res.sendFile(path.join(DIST_DIR, 'index.html'))
  })
}

const port = Number(process.env.PORT) || Number(process.env.API_PORT) || 3001
app.listen(port, () => {
  console.log(`Contexta API listening on http://localhost:${port}`)
  if (SERVE_STATIC) console.log('Serving built frontend from dist/ (production mode)')
  if (!process.env.OPENROUTER_API_KEY) console.warn('WARNING: OPENROUTER_API_KEY is missing — translations will fail.')
})
