import type { Exchange, HistoryEntry, Issue, Lang } from './types'
import { CONFIDENCE_THRESHOLD } from './types'

// Printable bilingual visit summary — client mirror of server/handout.mjs.
//
// Types AND the fetch helper live together here rather than in types.ts / api.ts: the
// handout is a self-contained feature with one endpoint, and keeping its surface in one
// module means nothing in the core translation path has to change to carry it.

export type HandoutCategory = 'medication' | 'followup' | 'test' | 'referral' | 'red_flag' | 'other'

// Same {type,term,generic,side,note} shape the live pipeline emits (buildMedicationsPayload),
// so this is the familiar medication-trust object, not a second dialect of it. Only brand
// flags are produced for handout lines — see brandFlags() in server/handout.mjs, which means
// the array is EMPTY for the common case of a generic drug name (hydrocortisone, amoxicillin);
// only catalogue brand names produce a flag.
//
// `side` is 'source' | 'translation', mirroring MedicationFlag in types.ts and the server's
// actual output — NOT 'source' | 'target'. Verified against server/handout.mjs:242-243.
export interface HandoutMedicationFlag {
  type: string
  term: string
  generic: string
  side: 'source' | 'translation'
  note: string
}
export type MedicationFlag = HandoutMedicationFlag

export interface HandoutItem {
  id: string
  category: HandoutCategory
  /** The instruction, in the CLINICIAN's language. */
  text: string
  /** Verbatim substring of what the clinician actually said — the traceability proof. */
  sourceQuote: string
  /** In the PATIENT's language. Null when the line could not be translated at all. */
  translation: string | null
  backTranslation: string | null
  /** 0-100 meaning-survival score; null when the line is unverifiable. */
  score: number | null
  issues: Issue[]
  /** Server-computed: score !== null && score >= CONFIDENCE_THRESHOLD. */
  verified: boolean
  medicationFlags: HandoutMedicationFlag[]
}

export interface VisitSummary {
  clinicianLang: Lang
  patientLang: Lang
  /** ISO timestamp — the only date on the printed sheet. */
  generatedAt: string
  /** Total items the model produced that failed a safety guard. Never hide this. */
  dropped: number
  /**
   * Breakdown of `dropped`. OPTIONAL: it was added after the endpoint shipped, so a response
   * without it must still render (the UI falls back to the `dropped` total alone).
   *
   * The two counts are not interchangeable, and blending them tells the clinician something
   * false about the one they would most want to eyeball:
   *   untraceable — the line couldn't be traced to something the clinician said
   *   medication  — the line named a medication the clinician didn't mention in that part
   *                 of the visit
   * Duplicates are counted in neither: a repetition is not a failed instruction.
   */
  droppedDetail?: { untraceable: number; medication: number }
  /**
   * Verbatim clinician speech behind MEDICATION-scope drops only — capped at 4 and deduped,
   * so this is a sample, NOT a count: always take the number from droppedDetail.medication
   * and treat this array as illustrative examples.
   *
   * Guard-1 (untraceable) drops are deliberately absent and must stay absent. Their quotes
   * are unverified model output that failed the substring check precisely because it may be
   * fabricated — rendering them would show the clinician invented text attributed to their
   * own mouth, which is the exact failure this whole feature exists to prevent.
   */
  droppedQuotes?: string[]
  items: HandoutItem[]
}

export interface VisitSummaryRequest {
  /** Delivered exchanges only, each carrying the ORIGINAL text in its speaker's language. */
  transcript: HistoryEntry[]
  clinicianLang: Lang
  patientLang: Lang
  specialty?: string
}

/**
 * POST /api/visit-summary. Slow by design (12 lines × 3 model calls at concurrency 4 —
 * roughly 15-25s), so callers should always pass an AbortSignal they can surface as a
 * Cancel control. Error bodies are `{ error }`, matching the rest of the API.
 */
export async function requestVisitSummary(
  body: VisitSummaryRequest,
  signal?: AbortSignal,
): Promise<VisitSummary> {
  const res = await fetch('/api/visit-summary', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  })
  if (!res.ok) {
    let message = `Visit summary failed (${res.status})`
    try {
      const data = await res.json()
      if (data?.error) message = data.error
    } catch {
      /* keep default */
    }
    throw new Error(message)
  }
  return res.json()
}

export interface CategoryMeta {
  /** Section heading on the sheet. */
  label: string
  /** Sort order — lower prints first. */
  rank: number
  /** Categories a patient must not miss; the sheet gives these a heavier heading. */
  emphasis: boolean
}

// Ordering is a clinical decision, not an alphabetical one. Medications come first because
// they are the instructions acted on daily and the ones a pharmacist will be shown; red
// flags come second because they are the ones that decide whether the patient comes back.
// 'other' is last so an unclassified line can never displace either.
export const CATEGORY_META: Record<HandoutCategory, CategoryMeta> = {
  medication: { label: 'Medications',            rank: 1, emphasis: true },
  red_flag:   { label: 'Come back / seek help if', rank: 2, emphasis: true },
  followup:   { label: 'Follow-up',              rank: 3, emphasis: false },
  test:       { label: 'Tests',                  rank: 4, emphasis: false },
  referral:   { label: 'Referrals',              rank: 5, emphasis: false },
  other:      { label: 'Other instructions',     rank: 6, emphasis: false },
}

export interface HandoutGroup {
  category: HandoutCategory
  meta: CategoryMeta
  items: HandoutItem[]
}

/** Groups items into printable sections, ordered by CATEGORY_META.rank. Empty sections drop out. */
export function groupByCategory(items: HandoutItem[]): HandoutGroup[] {
  const groups = new Map<HandoutCategory, HandoutItem[]>()
  for (const item of items) {
    // An unknown category from a future server version files under 'other' rather than
    // vanishing — the server's parser makes the same choice for the same reason.
    const category: HandoutCategory = item.category in CATEGORY_META ? item.category : 'other'
    const bucket = groups.get(category)
    if (bucket) bucket.push(item)
    else groups.set(category, [item])
  }
  return [...groups.entries()]
    .map(([category, list]) => ({ category, meta: CATEGORY_META[category], items: list }))
    .sort((a, b) => a.meta.rank - b.meta.rank)
}

/**
 * Whether an item CAN be printed at all — a hard eligibility rule, not a preference.
 *
 * `translation === null` is categorically different from `verified === false`: the latter is
 * a low-confidence line the clinician may knowingly vouch for, while the former never got a
 * patient-language rendering at all. Printing it would put a line on the patient's sheet with
 * nothing on it the patient can read, so no checkbox may override this.
 */
export function canPrint(item: HandoutItem): boolean {
  return item.translation !== null
}

/**
 * Whether an item may be printed WITHOUT the clinician deliberately opting it in.
 * A line only qualifies once it is printable at all AND carries a passing meaning-survival
 * score — an unproven line must never reach the patient's hands looking like a proven one.
 */
export function isPrintableByDefault(item: HandoutItem): boolean {
  return canPrint(item) && item.verified
}

/** Ids checked when the sheet first opens. */
export function defaultSelection(items: HandoutItem[]): Set<string> {
  return new Set(items.filter(isPrintableByDefault).map((i) => i.id))
}

/**
 * Plain-text patient-language rendering of the selected items, for the Copy button —
 * what a clinician would paste into an EMR note or a messaging app. Clinician-language
 * originals are omitted on purpose: this is the patient's copy of the sheet.
 */
export function patientPlainText(summary: VisitSummary, selected: Set<string>): string {
  const blocks: string[] = []
  for (const group of groupByCategory(summary.items)) {
    // The null-translation check gates this too (and narrows the type): falling back to the
    // clinician-language `text` would put language the patient cannot read into a payload
    // labelled as the patient's copy.
    const lines: string[] = []
    for (const item of group.items) {
      if (!selected.has(item.id) || item.translation === null) continue
      lines.push(`• ${item.translation}`)
    }
    if (lines.length) blocks.push([group.meta.label, ...lines].join('\n'))
  }
  return blocks.join('\n\n')
}

/** Long-form date for the sheet header. Falls back to the raw string if unparseable. */
export function formatGeneratedAt(iso: string): string {
  const ms = Date.parse(iso)
  if (Number.isNaN(ms)) return iso
  return new Date(ms).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  })
}

// --- Transcript selection -------------------------------------------------

/**
 * Whether the patient actually saw this exchange. Mirrors the visibility rule in
 * MessageBubble (`hidden`): anything still in flight, gated, discarded, errored, or held
 * behind a human-review blur was never delivered, and feeding it to the extractor would
 * let text the patient never received turn into a printed instruction.
 */
export function isDelivered(ex: Exchange): boolean {
  if (ex.status === 'translating' || ex.status === 'backtranslating' || ex.status === 'verifying') return false
  if (ex.status === 'needs_confirmation' || ex.status === 'rejected' || ex.status === 'error') return false
  if (ex.status === 'escalated') {
    // A timed-out escalation has revealed its machine translation, so it counts; one still
    // awaiting a translator (and below threshold) is still blurred on screen.
    const timedOut = ex.escalation?.phase === 'timed_out'
    if (!timedOut && (ex.score === null || ex.score < CONFIDENCE_THRESHOLD)) return false
  }
  return true
}

/** Delivered exchanges as the transcript the endpoint expects (originals, own language). */
export function deliveredTranscript(exchanges: Exchange[]): HistoryEntry[] {
  return exchanges
    .filter(isDelivered)
    .map((ex) => ({ speaker: ex.speaker, lang: ex.sourceLang, text: ex.original }))
}

/**
 * Delivered clinician turns are the only material the extractor may quote (the server's
 * substring guard runs against clinician originals alone), so this — not the total number
 * of messages — is what decides whether a summary is worth generating.
 */
export function countClinicianTurns(transcript: HistoryEntry[]): number {
  return transcript.filter((t) => t.speaker === 'clinician').length
}

// Below this, a "summary" would be a restatement of a single sentence the patient just
// read on screen — the round trip is not worth 20 seconds of the visit.
export const MIN_CLINICIAN_TURNS = 2
