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

// Medication pinning surfaced by the server pipeline (advisory metadata only — never gates
// a translation). Mirrors server/pipeline.mjs buildMedicationsPayload().
export interface MedicationDetection {
  term: string
  generic: string
  isBrand: boolean
  side: 'source' | 'translation'
}

export interface MedicationFlag {
  type: 'brand' | 'possible_mismatch'
  term: string
  generic: string
  side: 'source' | 'translation'
  soft?: boolean
  note: string
}

export interface Medications {
  detected: MedicationDetection[]
  flags: MedicationFlag[]
  note: string | null
}

export interface Escalation {
  id: number
  exchange: Exchange
  sourceLang: Lang
  targetLang: Lang
  trigger: string
  status: 'open' | 'claimed' | 'resolved' | 'timed_out'
  claimedBy: number | null
  correctedTranslation: string | null
  editedSpans: SuspectSpan[] | null
  createdAt: number
  resolvedAt: number | null
  // Live queue/presence metadata added by the server (withMeta). Additive — present
  // on POST /api/escalations responses and on SSE escalation objects.
  position?: number | null
  translatorsOnline?: number
  claimedByName?: string | null
}

// Phase of a human-review handoff, tracked client-side on the escalated Exchange so
// the bubble can show queue progress instead of a static "waiting" message.
//   queued    — open in the queue, no translator has claimed it yet
//   claimed   — a named translator is actively reviewing
//   timed_out — exceeded the review window; machine translation is revealed as a
//               fallback, but a late resolution can still upgrade the bubble
//   resolved  — a human-verified correction has replaced the translation
export type EscalationPhase = 'queued' | 'claimed' | 'timed_out' | 'resolved'

export interface EscalationProgress {
  id: number
  phase: EscalationPhase
  position?: number | null
  translatorsOnline?: number
  claimedByName?: string | null
  // When the handoff was requested (client clock), for the belt-and-suspenders
  // client-side timeout fallback in case the SSE escalation_timeout is missed.
  escalatedAt?: number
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
  medications?: Medications
  humanCorrection?: string
  // Human-review handoff progress, present once an exchange is escalated. Drives the
  // phase-aware waiting UI on the bubble; cleared/normalized on resolve + persistence.
  escalation?: EscalationProgress
  status: ExchangeStatus
  mode: Mode
  error?: string
  timestamp: number
  // Set the moment this translation is played aloud to the other person, and only
  // then. Ambient mode speaks a translation as soon as the forward pass completes,
  // which is BEFORE the back-translation and judge have run — so an exchange can be
  // heard by the patient and only afterwards land in `needs_confirmation` or
  // `rejected`. The UI must not then claim the translation is "awaiting review" as
  // if it were still contained; it has already left the room. This field is what
  // lets the bubble tell the truth about that. Absent on every tap-to-talk exchange,
  // where playback is manual and always follows the verdict.
  spokenAt?: number
  // The text this turn originally carried, kept when the clinician edits it and re-runs
  // the translation. Recorded rather than overwritten because editing is nearly always
  // fixing a transcription error, and the transcript is a clinical record: what the
  // microphone actually heard is evidence, and quietly replacing it would leave a corrected
  // sentence looking like what was said all along. Set once — a second edit does not chain,
  // it keeps pointing at the first captured version. The source audio clip, where present,
  // is retained across an edit for the same reason.
  editedFrom?: string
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

// --- Named conversation persistence (opt-in server storage) ---
// Mirrors server/conversations.mjs (camelCase). `title`, `specialty`, `mode` may be
// null server-side (created without them / normalized away).
export interface Conversation {
  id: number
  createdAt: number
  updatedAt: number
  title: string | null
  clinicianLang: Lang
  patientLang: Lang
  specialty: string | null
  mode: Mode | null
  // Who wrote `title`: 'auto' (generated from the transcript) or 'manual' (renamed
  // by the clinician). Rows created before this existed report 'manual' — the
  // server never lets an auto title overwrite a manual one, so unknown provenance
  // is treated as protected.
  titleSource: 'auto' | 'manual'
}

// GET /api/conversations list row — adds the cheap SQL-computed summary fields.
export interface ConversationListItem extends Conversation {
  exchangeCount: number
  preview: string | null
}

// GET /api/conversations/:id — full record with ordered exchanges.
export interface ConversationDetail extends Conversation {
  exchanges: Exchange[]
}

// Autosave indicator state for the current (server-linked) conversation.
export type SaveStatus = 'idle' | 'saving' | 'saved' | 'error'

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
