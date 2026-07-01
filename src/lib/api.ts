import type { Anchor, ContextEntry, Issue, Lang, Mode } from './types'

export interface TranslateRequest {
  text: string
  sourceLang: Lang
  targetLang: Lang
  mode: Mode
  context: ContextEntry[]
}

export interface Verdict {
  score: number | null
  issues: Issue[]
  summary: string
}

export interface StreamHandlers {
  onAnchors?: (anchors: Anchor[]) => void
  onDelta?: (text: string) => void
  onTranslation?: (text: string) => void
  onStage?: (stage: 'backtranslating' | 'verifying') => void
  onBackTranslation?: (text: string) => void
  onVerdict?: (verdict: Verdict) => void
  onError?: (message: string) => void
}

export async function streamTranslate(req: TranslateRequest, handlers: StreamHandlers, signal?: AbortSignal) {
  const res = await fetch('/api/translate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(req),
    signal,
  })
  if (!res.ok) {
    let message = `Request failed (${res.status})`
    try {
      const body = await res.json()
      if (body?.error) message = body.error
    } catch {
      /* keep default */
    }
    throw new Error(message)
  }
  if (!res.body) throw new Error('Streaming is not supported in this browser.')

  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''

  const dispatch = (event: string, payload: string) => {
    let data: any
    try {
      data = JSON.parse(payload)
    } catch {
      return
    }
    switch (event) {
      case 'anchors':
        handlers.onAnchors?.(data.anchors ?? [])
        break
      case 'delta':
        handlers.onDelta?.(data.text ?? '')
        break
      case 'translation':
        handlers.onTranslation?.(data.text ?? '')
        break
      case 'stage':
        handlers.onStage?.(data.stage)
        break
      case 'backtranslation':
        handlers.onBackTranslation?.(data.text ?? '')
        break
      case 'verdict':
        handlers.onVerdict?.({
          score: typeof data.score === 'number' && Number.isFinite(data.score) ? data.score : null,
          issues: Array.isArray(data.issues) ? data.issues : [],
          summary: typeof data.summary === 'string' ? data.summary : '',
        })
        break
      case 'error':
        handlers.onError?.(data.message ?? 'The translation pipeline failed.')
        break
    }
  }

  const processBuffer = () => {
    const frames = buffer.split('\n\n')
    buffer = frames.pop() ?? ''
    for (const frame of frames) {
      let event = 'message'
      const dataLines: string[] = []
      for (const line of frame.split('\n')) {
        if (line.startsWith('event:')) event = line.slice(6).trim()
        else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim())
      }
      if (dataLines.length) dispatch(event, dataLines.join('\n'))
    }
  }

  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    processBuffer()
  }
}

export async function fetchHealth(): Promise<{ ok: boolean; models: Record<string, string> } | null> {
  try {
    const res = await fetch('/api/health')
    if (!res.ok) return null
    return await res.json()
  } catch {
    return null
  }
}
