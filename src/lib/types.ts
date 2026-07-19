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
  | 'escalated' // sent to a human translator — awaiting correction
  | 'human_verified' // corrected/approved by a human translator
  | 'error'

export interface Issue {
  type: string
  detail: string
}

export interface Anchor {
  source: string
  target: string
  // Canonical MeSH preferred term in the source language (standardized reference).
  label?: string
}

// SNOMED CT + ICD-10 terminology enrichment that scoped the translation to its clinical
// domain. `domains` is the highest-level narrowing signal (specialties).
export interface TerminologyEnrichment {
  snomed: { conceptId: string; term: string; hierarchyPath: string[] }[]
  icd10: { code: string; term: string }[]
  domains: string[]
}

export interface SuspectSpan {
  start: number
  end: number
  reason: 'pharmacy' | 'anchor_mismatch' | 'judge_issue'
  suggestion?: string
}

export interface Routing {
  recommended: boolean
  reasons: ('low_confidence' | 'pharmacy_terms')[]
  suspectSpans: SuspectSpan[]
}

export interface Escalation {
  id: number
  exchange: Exchange
  sourceLang: Lang
  targetLang: Lang
  trigger: string
  status: 'open' | 'claimed' | 'resolved' | 'cancelled'
  claimedBy: number | null
  correctedTranslation: string | null
  editedSpans: SuspectSpan[] | null
  createdAt: number
  resolvedAt: number | null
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
  enrichment?: TerminologyEnrichment
  routing?: Routing
  humanCorrection?: string
  status: ExchangeStatus
  mode: Mode
  error?: string
  timestamp: number
  // Present only when the exchange originated from recorded audio: an in-memory
  // object URL for the source clip and the {start,end} offsets (seconds) of the
  // spoken segment, so the clinician can replay exactly what was dictated.
  audioUrl?: string
  audioStart?: number
  audioEnd?: number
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
