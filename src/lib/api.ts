import type { Anchor, ContextEntry, Escalation, Exchange, Issue, Lang, Mode, Routing, TerminologyEnrichment } from './types'

export interface TranslateRequest {
  id?: string
  text: string
  sourceLang: Lang
  targetLang: Lang
  mode: Mode
  context: ContextEntry[]
  specialty?: string
}

export interface Verdict {
  score: number | null
  issues: Issue[]
  summary: string
}

export interface StreamHandlers {
  onAnchors?: (anchors: Anchor[]) => void
  onEnrichment?: (enrichment: TerminologyEnrichment) => void
  onDelta?: (text: string) => void
  onTranslation?: (text: string) => void
  onStage?: (stage: 'backtranslating' | 'verifying') => void
  onBackTranslation?: (text: string) => void
  onVerdict?: (verdict: Verdict) => void
  onRouting?: (routing: Routing) => void
  onError?: (message: string) => void
}

// Splits complete SSE frames off `buffer`, invoking `dispatch(event, payload)` for
// each, and returns the unfinished remainder to carry into the next chunk.
function drainSSE(buffer: string, dispatch: (event: string, payload: string) => void): string {
  const frames = buffer.split('\n\n')
  const rest = frames.pop() ?? ''
  for (const frame of frames) {
    let event = 'message'
    const dataLines: string[] = []
    for (const line of frame.split('\n')) {
      if (line.startsWith('event:')) event = line.slice(6).trim()
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim())
    }
    if (dataLines.length) dispatch(event, dataLines.join('\n'))
  }
  return rest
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
      case 'enrichment':
        handlers.onEnrichment?.({
          snomed: Array.isArray(data.snomed) ? data.snomed : [],
          icd10: Array.isArray(data.icd10) ? data.icd10 : [],
          domains: Array.isArray(data.domains) ? data.domains : [],
        })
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
      case 'routing':
        handlers.onRouting?.({
          recommended: data.recommended === true,
          reasons: Array.isArray(data.reasons) ? data.reasons : [],
          suspectSpans: Array.isArray(data.suspectSpans) ? data.suspectSpans : [],
        })
        break
      case 'error':
        handlers.onError?.(data.message ?? 'The translation pipeline failed.')
        break
    }
  }

  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    buffer = drainSSE(buffer, dispatch)
  }
}

export type EscalationTrigger = 'low_confidence' | 'pharmacy_terms' | 'manual'

/** Hands an exchange off to a human translator. Resolves with the created escalation. */
export async function createEscalation(exchange: Exchange, trigger: EscalationTrigger[]): Promise<Escalation> {
  const res = await fetch('/api/escalations', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ exchange, trigger }),
  })
  if (!res.ok) {
    let message = `Escalation failed (${res.status})`
    try {
      const body = await res.json()
      if (body?.error) message = body.error
    } catch {
      /* keep default */
    }
    throw new Error(message)
  }
  return res.json()
}

export interface EscalationStreamHandlers {
  onCreated?: (escalation: Escalation) => void
  onClaimed?: (escalation: Escalation) => void
  onReleased?: (escalation: Escalation) => void
  onResolved?: (escalation: Escalation) => void
}

/**
 * Subscribes to the live escalation feed (same fetch-based SSE mechanism as
 * streamTranslate) and reconnects automatically after a dropped connection.
 * Returns a close function.
 */
export function openEscalationStream(handlers: EscalationStreamHandlers): () => void {
  const ctrl = new AbortController()
  const dispatch = (event: string, payload: string) => {
    let escalation: Escalation
    try {
      escalation = JSON.parse(payload)
    } catch {
      return
    }
    switch (event) {
      case 'escalation_created':
        handlers.onCreated?.(escalation)
        break
      case 'escalation_claimed':
        handlers.onClaimed?.(escalation)
        break
      case 'escalation_released':
        handlers.onReleased?.(escalation)
        break
      case 'escalation_resolved':
        handlers.onResolved?.(escalation)
        break
    }
  }
  void (async () => {
    for (;;) {
      try {
        const res = await fetch('/api/escalations/stream', { signal: ctrl.signal })
        if (res.ok && res.body) {
          const reader = res.body.getReader()
          const decoder = new TextDecoder()
          let buffer = ''
          for (;;) {
            const { done, value } = await reader.read()
            if (done) break
            buffer += decoder.decode(value, { stream: true })
            buffer = drainSSE(buffer, dispatch)
          }
        }
      } catch {
        /* dropped connection or abort — retried (or exited) below */
      }
      if (ctrl.signal.aborted) return
      await new Promise((resolve) => setTimeout(resolve, 3000))
      if (ctrl.signal.aborted) return
    }
  })()
  return () => ctrl.abort()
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
