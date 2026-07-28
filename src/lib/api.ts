import type { Anchor, Conversation, ConversationDetail, ConversationListItem, ContextEntry, Escalation, Exchange, HistoryEntry, Issue, Lang, Medications, Mode, Routing, TerminologyEnrichment } from './types'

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
  onMedications?: (medications: Medications) => void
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
      case 'medications':
        handlers.onMedications?.({
          detected: Array.isArray(data.detected) ? data.detected : [],
          flags: Array.isArray(data.flags) ? data.flags : [],
          note: typeof data.note === 'string' ? data.note : null,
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
  // escalation_timeout carries only { id } (the escalation id), not a full object.
  onTimeout?: (data: { id: number }) => void
}

/** Online translators covering a language pair — the clinician app's honest-UX pre-check. */
export async function fetchPresence(src: string, tgt: string): Promise<number> {
  try {
    const res = await fetch(`/api/escalations/presence?src=${encodeURIComponent(src)}&tgt=${encodeURIComponent(tgt)}`)
    if (!res.ok) return 0
    const data = await res.json()
    return typeof data?.translatorsOnline === 'number' ? data.translatorsOnline : 0
  } catch {
    return 0
  }
}

/**
 * Subscribes to the live escalation feed (same fetch-based SSE mechanism as
 * streamTranslate) and reconnects automatically after a dropped connection.
 * Returns a close function.
 */
export function openEscalationStream(handlers: EscalationStreamHandlers): () => void {
  const ctrl = new AbortController()
  const dispatch = (event: string, payload: string) => {
    let data: any
    try {
      data = JSON.parse(payload)
    } catch {
      return
    }
    switch (event) {
      case 'escalation_created':
        handlers.onCreated?.(data as Escalation)
        break
      case 'escalation_claimed':
        handlers.onClaimed?.(data as Escalation)
        break
      case 'escalation_released':
        handlers.onReleased?.(data as Escalation)
        break
      case 'escalation_resolved':
        handlers.onResolved?.(data as Escalation)
        break
      case 'escalation_timeout':
        // Payload is { id } (escalation id), not a full escalation object.
        if (typeof data?.id === 'number') handlers.onTimeout?.({ id: data.id })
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

// --- Named conversation persistence (opt-in server storage) ---------------
//
// Thin wrappers over /api/conversations (camelCase, { error } bodies). Errors are
// surfaced as an Error whose `.status` carries the HTTP code, so callers can, e.g.,
// unlink a locally-linked conversation that was purged server-side (404).

export interface ApiError extends Error {
  status?: number
}

async function readError(res: Response, fallback: string): Promise<ApiError> {
  let message = fallback
  try {
    const body = await res.json()
    if (body?.error) message = body.error
  } catch {
    /* keep default */
  }
  const err = new Error(message) as ApiError
  err.status = res.status
  return err
}

export interface CreateConversationBody {
  title?: string | null
  clinicianLang: Lang
  patientLang: Lang
  specialty?: string | null
  mode?: Mode | null
  // Defaults to 'auto' server-side: a title supplied at creation is a placeholder
  // the auto-titler is expected to replace once the visit has enough content.
  titleSource?: 'auto' | 'manual'
}

/** Creates the server record for opt-in saving. Resolves with the new conversation. */
export async function createConversation(body: CreateConversationBody): Promise<Conversation> {
  const res = await fetch('/api/conversations', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!res.ok) throw await readError(res, `Could not create conversation (${res.status}).`)
  return res.json()
}

/** Lists saved conversations, newest-updated first, with preview + exchange count. */
export async function listConversations(): Promise<ConversationListItem[]> {
  const res = await fetch('/api/conversations')
  if (!res.ok) throw await readError(res, `Could not load conversations (${res.status}).`)
  return res.json()
}

/** Fetches a full conversation (metadata + ordered exchanges) for reopening. */
export async function getConversation(id: number | string): Promise<ConversationDetail> {
  const res = await fetch(`/api/conversations/${id}`)
  if (!res.ok) throw await readError(res, `Could not open conversation (${res.status}).`)
  return res.json()
}

export interface PutExchangesBody {
  exchanges: { id: string; data: Exchange }[]
  title?: string
  updatedLangs?: { clinicianLang?: Lang; patientLang?: Lang }
}

/** Replace-all autosave of the full exchange list (+ optional title / language pair). */
export async function putConversationExchanges(
  id: number | string,
  body: PutExchangesBody,
): Promise<ConversationDetail> {
  const res = await fetch(`/api/conversations/${id}/exchanges`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!res.ok) throw await readError(res, `Autosave failed (${res.status}).`)
  return res.json()
}

export interface PatchConversationBody {
  title?: string | null
  specialty?: string | null
  mode?: Mode | null
  clinicianLang?: Lang
  patientLang?: Lang
  // Omitted means 'manual' server-side, so an ordinary rename stays authoritative.
  // The auto-titler must pass 'auto' explicitly; the server then refuses to
  // overwrite a title the clinician set by hand (returning the row unchanged, 200).
  titleSource?: 'auto' | 'manual'
}

/** Renames / updates conversation metadata. */
export async function patchConversation(id: number | string, body: PatchConversationBody): Promise<Conversation> {
  const res = await fetch(`/api/conversations/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!res.ok) throw await readError(res, `Update failed (${res.status}).`)
  return res.json()
}

/** Hard-deletes a conversation (cascade). Resolves once removed. */
export async function deleteConversation(id: number | string): Promise<void> {
  const res = await fetch(`/api/conversations/${id}`, { method: 'DELETE' })
  if (!res.ok && res.status !== 204) throw await readError(res, `Delete failed (${res.status}).`)
}

/**
 * Generates a short clinical title for a saved conversation. Null when unusable —
 * the server returns null when there isn't enough conversation yet, or when the
 * candidate title tripped its PHI guard. Callers should leave the existing title
 * alone in that case rather than treating it as an error.
 */
export async function generateConversationTitle(body: {
  history: HistoryEntry[]
  lang: Lang
}): Promise<string | null> {
  const res = await fetch('/api/conversation-title', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!res.ok) throw await readError(res, `Could not generate a title (${res.status}).`)
  const data = await res.json()
  return typeof data?.title === 'string' && data.title.trim() ? data.title : null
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
