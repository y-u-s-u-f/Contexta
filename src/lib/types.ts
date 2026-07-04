import type { Lang } from './languages'
export type { Lang } from './languages'
export type Speaker = 'clinician' | 'patient'
export type Mode = 'refined' | 'direct'

export type ExchangeStatus =
  | 'translating'
  | 'backtranslating'
  | 'verifying'
  | 'auto' // score >= 90, passed straight through
  | 'needs_confirmation' // score < 90 (or unverifiable) — clinician must act
  | 'confirmed' // clinician explicitly approved
  | 'rejected' // clinician discarded
  | 'error'

export interface Issue {
  type: string
  detail: string
}

export interface Anchor {
  source: string
  target: string
}

export interface Exchange {
  id: string
  speaker: Speaker
  sourceLang: Lang
  targetLang: Lang
  original: string
  translation: string
  backTranslation: string
  score: number | null
  issues: Issue[]
  summary: string
  anchors: Anchor[]
  status: ExchangeStatus
  mode: Mode
  error?: string
  timestamp: number
}

export interface ContextEntry {
  speaker: Speaker
  sourceLang: Lang
  original: string
}

export interface HistoryEntry {
  speaker: Speaker
  lang: Lang
  text: string
}

export const CONFIDENCE_THRESHOLD = 90

export const SPEAKER_META: Record<Speaker, { label: string }> = {
  clinician: { label: 'Clinician' },
  patient: { label: 'Patient' },
}
