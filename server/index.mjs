import 'dotenv/config'
import express from 'express'
import { runExchange, MODELS } from './pipeline.mjs'

const app = express()
app.use(express.json({ limit: '1mb' }))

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
        (c.sourceLang === 'en' || c.sourceLang === 'fr') &&
        typeof c.original === 'string' &&
        c.original.trim(),
    )
    .slice(-6)
    .map((c) => ({ speaker: c.speaker, sourceLang: c.sourceLang, original: c.original.slice(0, 2000) }))
}

app.post('/api/translate', async (req, res) => {
  const { text, sourceLang, targetLang, mode, context } = req.body ?? {}
  const langs = ['en', 'fr']
  if (
    typeof text !== 'string' ||
    !text.trim() ||
    text.length > 4000 ||
    !langs.includes(sourceLang) ||
    !langs.includes(targetLang) ||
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

  const send = (event, data) => {
    if (!res.writableEnded) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
  }

  // Stop paying for model calls the moment the client goes away.
  const controller = new AbortController()
  res.on('close', () => controller.abort())

  try {
    await runExchange({
      text: text.trim(),
      sourceLang,
      targetLang,
      mode: mode === 'direct' ? 'direct' : 'refined',
      context: sanitizeContext(context),
      send,
      signal: controller.signal,
    })
    send('done', {})
  } catch (err) {
    if (controller.signal.aborted) {
      console.log('[pipeline] client disconnected — aborted')
    } else {
      console.error('[pipeline]', err)
      send('error', { message: err instanceof Error ? err.message : 'The translation pipeline failed.' })
    }
  } finally {
    res.end()
  }
})

const port = Number(process.env.API_PORT) || 3001
app.listen(port, () => {
  console.log(`Contexta API listening on http://localhost:${port}`)
  if (!process.env.OPENROUTER_API_KEY) console.warn('WARNING: OPENROUTER_API_KEY is missing — translations will fail.')
})
