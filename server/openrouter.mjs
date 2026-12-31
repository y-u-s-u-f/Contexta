const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions'
const OPENROUTER_STT_URL = 'https://openrouter.ai/api/v1/audio/transcriptions'
const OPENROUTER_TTS_URL = 'https://openrouter.ai/api/v1/audio/speech'

// Per-operation wall-clock budgets. Without these an upstream hang would tie up a
// request (and the client) indefinitely — the only prior abort was client-disconnect.
const TIMEOUTS = { chat: 60_000, transcribe: 90_000, tts: 30_000 }

// Distinguishable error so routes can map a hung upstream to HTTP 504 rather than a
// generic 500/502. `.timeout` is the cheap flag callers check without importing the class.
export class OpenRouterTimeoutError extends Error {
  constructor(op, ms) {
    super(`OpenRouter ${op} timed out after ${Math.round(ms / 1000)}s`)
    this.name = 'OpenRouterTimeoutError'
    this.timeout = true
  }
}

// Combine a fresh timeout signal with any caller-supplied signal (client-disconnect).
// AbortSignal.any aborts with the reason of whichever fires first, so a timeout surfaces
// as a DOMException named 'TimeoutError' while a client abort stays 'AbortError'.
function timeoutSignal(ms, caller) {
  const t = AbortSignal.timeout(ms)
  return caller ? AbortSignal.any([caller, t]) : t
}

function isTimeout(err) {
  return err?.name === 'TimeoutError'
}

function headers() {
  return {
    Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
    'Content-Type': 'application/json',
    'HTTP-Referer': 'http://localhost:5173',
    'X-Title': 'Contexta Health',
  }
}

async function raiseForStatus(res) {
  if (res.ok) return
  let detail = ''
  try {
    const body = await res.json()
    detail = body?.error?.message ?? JSON.stringify(body)
  } catch {
    detail = await res.text().catch(() => '')
  }
  throw new Error(`OpenRouter ${res.status}: ${detail || res.statusText}`)
}

export async function chat({ model, messages, temperature = 0.2, maxTokens = 1024, reasoning, signal }) {
  const ms = TIMEOUTS.chat
  try {
    const res = await fetch(OPENROUTER_URL, {
      method: 'POST',
      headers: headers(),
      body: JSON.stringify({ model, messages, temperature, max_tokens: maxTokens, reasoning }),
      signal: timeoutSignal(ms, signal),
    })
    await raiseForStatus(res)
    const data = await res.json()
    if (data?.choices?.[0]?.finish_reason === 'length') {
      throw new Error(`The ${model} response was truncated (token limit reached).`)
    }
    const text = data?.choices?.[0]?.message?.content
    if (typeof text !== 'string') throw new Error(`OpenRouter returned no content for ${model}`)
    return text.trim()
  } catch (err) {
    if (isTimeout(err)) throw new OpenRouterTimeoutError('chat', ms)
    throw err
  }
}

// `language` is OPTIONAL and omitted from the request body when absent, which is a
// meaningful difference rather than a convenience: forcing Whisper into the wrong language
// does not fail loudly — it emits garbled pseudo-text that then flows downstream LABELLED
// as the wrong language and produces confident nonsense. When the caller does not actually
// know who is speaking (ambient capture), it must not guess.
//
// Returns { text, detectedLang }. `detectedLang` is best-effort: OpenAI's own API surfaces
// `language` only under response_format:'verbose_json', so OpenRouter may well not expose
// it at all. null is an expected, normal outcome — the client has its own detector and
// treats this field as an upgrade, never as the source of truth.
export async function transcribe({ model, audioBase64, format, language, signal }) {
  const ms = TIMEOUTS.transcribe
  try {
    const res = await fetch(OPENROUTER_STT_URL, {
      method: 'POST',
      headers: headers(),
      body: JSON.stringify({
        model,
        input_audio: { data: audioBase64, format },
        ...(language ? { language } : {}),
        temperature: 0,
      }),
      signal: timeoutSignal(ms, signal),
    })
    await raiseForStatus(res)
    const data = await res.json()
    const text = data?.text
    if (typeof text !== 'string') throw new Error(`OpenRouter returned no transcript for ${model}`)
    return { text: text.trim(), detectedLang: typeof data?.language === 'string' ? data.language : null }
  } catch (err) {
    if (isTimeout(err)) throw new OpenRouterTimeoutError('transcribe', ms)
    throw err
  }
}

// Returns raw PCM bytes (16-bit mono @ 24kHz for Gemini TTS). Callers wrap it in a
// container. We request pcm rather than mp3 because Gemini TTS only emits pcm.
export async function synthesizeSpeech({ model, input, voice, signal }) {
  const ms = TIMEOUTS.tts
  try {
    const res = await fetch(OPENROUTER_TTS_URL, {
      method: 'POST',
      headers: headers(),
      body: JSON.stringify({ model, input, voice, response_format: 'pcm' }),
      signal: timeoutSignal(ms, signal),
    })
    await raiseForStatus(res)
    return Buffer.from(await res.arrayBuffer())
  } catch (err) {
    if (isTimeout(err)) throw new OpenRouterTimeoutError('tts', ms)
    throw err
  }
}

export async function* chatStream({ model, messages, temperature = 0.2, maxTokens = 1024, signal }) {
  const ms = TIMEOUTS.chat
  let res
  try {
    res = await fetch(OPENROUTER_URL, {
      method: 'POST',
      headers: headers(),
      body: JSON.stringify({ model, messages, temperature, max_tokens: maxTokens, stream: true }),
      signal: timeoutSignal(ms, signal),
    })
    await raiseForStatus(res)
  } catch (err) {
    if (isTimeout(err)) throw new OpenRouterTimeoutError('chat', ms)
    throw err
  }

  const decoder = new TextDecoder()
  let buffer = ''
  let finishReason = null
  const assertNotTruncated = () => {
    if (finishReason === 'length') {
      throw new Error(`The ${model} response was truncated (token limit reached).`)
    }
  }

  try {
    for await (const chunk of res.body) {
      buffer += decoder.decode(chunk, { stream: true })
      // SSE frames are separated by a blank line
      const frames = buffer.split('\n\n')
      buffer = frames.pop() ?? ''
      for (const frame of frames) {
        for (const line of frame.split('\n')) {
          if (!line.startsWith('data:')) continue
          const payload = line.slice(5).trim()
          if (payload === '[DONE]') {
            assertNotTruncated()
            return
          }
          let parsed
          try {
            parsed = JSON.parse(payload)
          } catch {
            continue // OpenRouter keep-alive comments / partial noise
          }
          if (parsed?.error) throw new Error(`OpenRouter stream error: ${parsed.error.message ?? 'unknown'}`)
          const choice = parsed?.choices?.[0]
          if (typeof choice?.finish_reason === 'string') finishReason = choice.finish_reason
          const delta = choice?.delta?.content
          if (typeof delta === 'string' && delta.length > 0) yield delta
        }
      }
    }
  } catch (err) {
    if (isTimeout(err)) throw new OpenRouterTimeoutError('chat', ms)
    throw err
  }
  assertNotTruncated()
}
