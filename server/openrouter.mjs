const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions'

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

export async function chat({ model, messages, temperature = 0.2, maxTokens = 1024, signal }) {
  const res = await fetch(OPENROUTER_URL, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify({ model, messages, temperature, max_tokens: maxTokens }),
    signal,
  })
  await raiseForStatus(res)
  const data = await res.json()
  if (data?.choices?.[0]?.finish_reason === 'length') {
    throw new Error(`The ${model} response was truncated (token limit reached).`)
  }
  const text = data?.choices?.[0]?.message?.content
  if (typeof text !== 'string') throw new Error(`OpenRouter returned no content for ${model}`)
  return text.trim()
}

export async function* chatStream({ model, messages, temperature = 0.2, maxTokens = 1024, signal }) {
  const res = await fetch(OPENROUTER_URL, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify({ model, messages, temperature, max_tokens: maxTokens, stream: true }),
    signal,
  })
  await raiseForStatus(res)

  const decoder = new TextDecoder()
  let buffer = ''
  let finishReason = null
  const assertNotTruncated = () => {
    if (finishReason === 'length') {
      throw new Error(`The ${model} response was truncated (token limit reached).`)
    }
  }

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
  assertNotTruncated()
}
