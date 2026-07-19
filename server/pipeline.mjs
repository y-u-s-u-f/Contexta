import { chat, chatStream } from './openrouter.mjs'
import { findAnchors } from './glossary.mjs'
import { enrichMessage } from './terminology.mjs'
import { translatorMessages, backTranslatorMessages, judgeMessages } from './prompts.mjs'
import { computeRouting } from './routing.mjs'

// Three different model families on purpose: the judge should not grade its own homework.
export const MODELS = {
  translator: process.env.CONTEXTA_TRANSLATOR_MODEL || 'anthropic/claude-sonnet-4.5',
  backTranslator: process.env.CONTEXTA_BACK_MODEL || 'google/gemini-2.5-flash',
  judge: process.env.CONTEXTA_JUDGE_MODEL || 'openai/gpt-5-mini',
  stt: process.env.CONTEXTA_STT_MODEL || 'openai/whisper-large-v3-turbo',
  tts: process.env.CONTEXTA_TTS_MODEL || 'google/gemini-3.1-flash-tts-preview',
  ttsVoice: process.env.CONTEXTA_TTS_VOICE || 'Kore',
}

function parseVerdict(raw) {
  let candidate = raw.replace(/```(?:json)?/gi, '').trim()
  const first = candidate.indexOf('{')
  const last = candidate.lastIndexOf('}')
  if (first === -1 || last <= first) return null
  candidate = candidate.slice(first, last + 1)
  let parsed
  try {
    parsed = JSON.parse(candidate)
  } catch {
    return null
  }
  const score = Number(parsed?.score)
  if (!Number.isFinite(score)) return null
  return {
    // floor, not round: a fractional score must fail toward the confirmation path
    score: Math.max(0, Math.min(100, Math.floor(score))),
    issues: Array.isArray(parsed.issues)
      ? parsed.issues
          .filter((i) => i && typeof i.detail === 'string')
          .map((i) => ({ type: typeof i.type === 'string' ? i.type : 'other', detail: i.detail }))
      : [],
    summary: typeof parsed.summary === 'string' ? parsed.summary : '',
  }
}

// Generous token budget scaled to the input so long messages are never silently cut;
// openrouter.mjs additionally throws if a response still hits the cap.
const tokenBudget = (chars) => Math.min(8000, Math.max(2000, Math.ceil(chars / 2)))

export async function runExchange({ text, sourceLang, targetLang, mode, context, specialty, send, signal }) {
  // Stage 0 — MeSH terminology anchors
  const anchors = findAnchors(text, sourceLang, targetLang)
  send('anchors', { anchors })

  // Stage 0b — SNOMED CT + ICD-10 terminology enrichment (never throws; scopes the
  // clinical domain so the translator disambiguates polysemous terms correctly).
  const enrichment = await enrichMessage(text, specialty)
  send('enrichment', enrichment)

  // Stage A — forward translation, streamed, with conversation context
  let translation = ''
  for await (const delta of chatStream({
    model: MODELS.translator,
    messages: translatorMessages({ text, sourceLang, targetLang, mode, context, anchors, enrichment, specialty }),
    temperature: mode === 'direct' ? 0.1 : 0.3,
    maxTokens: tokenBudget(text.length),
    signal,
  })) {
    translation += delta
    send('delta', { text: delta })
  }
  translation = translation.trim()
  if (!translation) throw new Error('The translator returned an empty translation.')
  send('translation', { text: translation })

  // Stage B — blind back-translation (isolated call: no context, no glossary)
  signal?.throwIfAborted()
  send('stage', { stage: 'backtranslating' })
  const backTranslation = await chat({
    model: MODELS.backTranslator,
    messages: backTranslatorMessages({ text: translation, sourceLang: targetLang, targetLang: sourceLang }),
    temperature: 0,
    maxTokens: tokenBudget(translation.length),
    signal,
  })
  send('backtranslation', { text: backTranslation })

  // Stage C — meaning-survival verdict
  signal?.throwIfAborted()
  send('stage', { stage: 'verifying' })
  const raw = await chat({
    model: MODELS.judge,
    messages: judgeMessages({ original: text, backTranslation, sourceLang }),
    temperature: 0,
    maxTokens: 2000,
    signal,
  })
  let verdict = parseVerdict(raw)
  if (!verdict) {
    // Unparseable verdict = unverified translation: fail safe into the confirmation path.
    console.error('[pipeline] unparseable judge output:', raw)
    verdict = {
      score: null,
      issues: [{ type: 'other', detail: 'Automatic verification was unavailable for this phrase.' }],
      summary: 'The verification model did not return a usable score — please review manually.',
    }
  }
  send('verdict', verdict)

  // Human-review routing signal — advisory only; a failure here must never break the pipeline.
  try {
    send(
      'routing',
      computeRouting({
        translation,
        score: verdict.score,
        issues: verdict.issues,
        anchors,
        enrichment,
        original: text,
      }),
    )
  } catch (err) {
    console.error('[pipeline] routing failed:', err)
    send('routing', { recommended: false, reasons: [], suspectSpans: [] })
  }
}
