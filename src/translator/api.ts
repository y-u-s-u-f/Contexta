// Fetch helpers for the human-translator dashboard. Self-contained on purpose:
// src/lib/api.ts is owned by the chat client and left untouched. Same conventions
// apply — relative /api paths (Vite dev proxy → :3001), JSON bodies, SSE stream.
import type { Escalation } from '../lib/types'

export interface TranslatorProfile {
  id: number
  name: string
  languagePairs: string[] // e.g. ["en-fr", "en-hi"]
}

export interface Session {
  token: string
  translator: TranslatorProfile
}

const SESSION_KEY = 'contexta.translator.session'

export function loadSession(): Session | null {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (parsed?.token && parsed?.translator?.id) return parsed as Session
  } catch {
    /* corrupt entry — treat as signed out */
  }
  return null
}

export function saveSession(session: Session | null) {
  try {
    if (session) sessionStorage.setItem(SESSION_KEY, JSON.stringify(session))
    else sessionStorage.removeItem(SESSION_KEY)
  } catch {
    /* storage unavailable — session just won't survive reloads */
  }
}

/** Thrown when an authenticated call comes back 401 — the caller drops to login. */
export class AuthError extends Error {
  constructor() {
    super('Session expired — please sign in again.')
    this.name = 'AuthError'
  }
}

async function errorMessage(res: Response, fallback: string): Promise<string> {
  try {
    const body = await res.json()
    if (body?.error) return body.error
  } catch {
    /* keep fallback */
  }
  return fallback
}

export async function login(name: string, pin: string): Promise<Session> {
  const res = await fetch('/api/translator/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, pin }),
  })
  if (!res.ok) throw new Error(await errorMessage(res, `Sign-in failed (${res.status})`))
  return res.json()
}

export async function fetchEscalations(): Promise<Escalation[]> {
  const res = await fetch('/api/escalations')
  if (!res.ok) throw new Error(`Could not load the queue (${res.status})`)
  const data = await res.json()
  if (Array.isArray(data)) return data
  if (Array.isArray(data?.escalations)) return data.escalations
  return []
}

async function authedPost(token: string, path: string, body?: unknown): Promise<Response> {
  const res = await fetch(path, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  if (res.status === 401) throw new AuthError()
  return res
}

export type ClaimResult =
  | { ok: true; escalation: Escalation | null }
  | { ok: false; status: number; message: string }

export async function claimEscalation(token: string, id: number): Promise<ClaimResult> {
  const res = await authedPost(token, `/api/escalations/${id}/claim`)
  if (res.ok) {
    let escalation: Escalation | null = null
    try {
      const body = await res.json()
      if (body?.id) escalation = body as Escalation
      else if (body?.escalation?.id) escalation = body.escalation as Escalation
    } catch {
      /* empty body — caller patches locally */
    }
    return { ok: true, escalation }
  }
  return { ok: false, status: res.status, message: await errorMessage(res, `Claim failed (${res.status})`) }
}

export async function releaseEscalation(token: string, id: number): Promise<void> {
  const res = await authedPost(token, `/api/escalations/${id}/release`)
  if (!res.ok) throw new Error(await errorMessage(res, `Release failed (${res.status})`))
}

export async function resolveEscalation(
  token: string,
  id: number,
  correctedTranslation: string,
  editedSpans: unknown[],
): Promise<void> {
  const res = await authedPost(token, `/api/escalations/${id}/resolve`, { correctedTranslation, editedSpans })
  if (!res.ok) throw new Error(await errorMessage(res, `Resolve failed (${res.status})`))
}

export type EscalationEvent =
  | 'escalation_created'
  | 'escalation_claimed'
  | 'escalation_released'
  | 'escalation_resolved'

const STREAM_EVENTS: EscalationEvent[] = [
  'escalation_created',
  'escalation_claimed',
  'escalation_released',
  'escalation_resolved',
]

/** Subscribe to the live escalation stream. Returns an unsubscribe function. */
export function subscribeEscalations(onEvent: (type: EscalationEvent, escalation: Escalation) => void): () => void {
  // Authenticate the stream with the stored session token so this translator is
  // counted as online for their language pairs (server presence is derived from
  // token-bearing SSE connections; see server/escalations.mjs /stream).
  const token = loadSession()?.token
  const url = token ? `/api/escalations/stream?token=${encodeURIComponent(token)}` : '/api/escalations/stream'
  const source = new EventSource(url)
  for (const type of STREAM_EVENTS) {
    source.addEventListener(type, (e) => {
      try {
        const escalation = JSON.parse((e as MessageEvent).data) as Escalation
        if (escalation?.id) onEvent(type, escalation)
      } catch {
        /* malformed frame — skip */
      }
    })
  }
  return () => source.close()
}
