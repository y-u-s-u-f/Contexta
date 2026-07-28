import { chat } from './openrouter.mjs'
import { findAnchors } from './glossary.mjs'
import { detectMedications } from './medications.mjs'
import { translatorMessages, backTranslatorMessages, judgeMessages, visitSummaryMessages } from './prompts.mjs'
import { MODELS, parseVerdict, tokenBudget } from './pipeline.mjs'

// Extraction runs on the translator family by default: this is the step where fabrication
// would enter, so it is the wrong place to economise on model quality (unlike suggestions
// or titles, which are cosmetic and use a cheap-fast model).
const HANDOUT_MODEL = process.env.CONTEXTA_HANDOUT_MODEL || MODELS.translator

const CONFIDENCE_THRESHOLD = 90 // must match src/lib/types.ts (and server/index.mjs)

const CATEGORIES = new Set(['medication', 'followup', 'test', 'referral', 'red_flag', 'other'])
const MAX_ITEMS = 12
const VERIFY_CONCURRENCY = 4
const MAX_DROPPED_QUOTES = 4 // enough to point at what is missing, few enough to read at a glance

// ---------------------------------------------------------------------------
// verifyTranslate — non-streaming sibling of runExchange
// ---------------------------------------------------------------------------

// Same three model families, same prompts, same judge threshold as the live pipeline —
// it returns a value instead of streaming, and uses chat() rather than chatStream().
// Kept as a separate function ON PURPOSE: runExchange is the hot path and is built around
// the SSE `send` callback, and bending it into a dual streaming/non-streaming shape would
// put the riskiest code in the repo at risk for a feature that runs once per visit.
//
// Mode is forced to 'refined': the patient has to be able to READ this sheet, unaided,
// possibly days later. The judge still guards meaning, so naturalness costs nothing here.
export async function verifyTranslate({ text, sourceLang, targetLang, specialty, signal }) {
  // Stage 0 — glossary anchors (authoritative for EN↔FR, empty elsewhere). No LLM anchor
  // extraction: those exist for inline highlighting in the chat UI, which the sheet has not got.
  const anchors = findAnchors(text, sourceLang, targetLang)

  // Stage A — forward translation. No conversation context and no terminology enrichment:
  // an instruction line is self-contained, and the enrichment race exists to save latency
  // on the hot path, which this is not.
  const translation = (
    await chat({
      model: MODELS.translator,
      messages: translatorMessages({
        text,
        sourceLang,
        targetLang,
        mode: 'refined',
        context: [],
        anchors,
        enrichment: null,
        specialty,
      }),
      temperature: 0.3, // same as runExchange for refined mode
      maxTokens: tokenBudget(text.length),
      signal,
    })
  ).trim()
  if (!translation) throw new Error('The translator returned an empty translation.')

  // Stage B — blind back-translation. Isolated exactly as in the pipeline: no context, no
  // anchors, no hint that this is a round trip. The isolation is what makes it evidence.
  signal?.throwIfAborted()
  const backTranslation = await chat({
    model: MODELS.backTranslator,
    messages: backTranslatorMessages({ text: translation, sourceLang: targetLang, targetLang: sourceLang }),
    temperature: 0,
    maxTokens: tokenBudget(translation.length),
    signal,
  })

  // Stage C — meaning-survival verdict.
  signal?.throwIfAborted()
  const raw = await chat({
    model: MODELS.judge,
    messages: judgeMessages({ original: text, backTranslation, sourceLang }),
    temperature: 0,
    maxTokens: 2000,
    signal,
  })
  const verdict = parseVerdict(raw) ?? {
    // Unparseable verdict = unverified line: fail safe, exactly as runExchange does. A null
    // score can never clear CONFIDENCE_THRESHOLD, so the line lands unverified in the UI.
    score: null,
    issues: [{ type: 'other', detail: 'Automatic verification was unavailable for this line.' }],
    summary: 'The verification model did not return a usable score — please review manually.',
  }

  return {
    translation,
    backTranslation,
    score: verdict.score,
    issues: verdict.issues,
    summary: verdict.summary,
  }
}

// ---------------------------------------------------------------------------
// parseHandoutItems — the anti-fabrication net
// ---------------------------------------------------------------------------

// Normalised key for dedupe: case- and whitespace-insensitive, trailing punctuation removed,
// so "Apply the ointment twice a day." and "apply the ointment twice a day" are one item.
const normText = (s) =>
  s
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/[.。!?！？;:,、]+$/u, '')
    .trim()

// Medication consistency guard. detectMedications() is a local, offline, whole-word lookup
// over a ~180-brand + generic catalogue, so this costs nothing.
//
// The check is deliberately ONE-DIRECTIONAL: a generic that appears in the extracted `text`
// but NOT in `clinicianTurn` means the model put a drug on a take-home sheet that the
// clinician did not say — the single worst failure this feature can produce. The reverse (a
// drug in the turn but not in the text) is fine and common: a turn is a longer span of speech
// than the one instruction distilled out of it.
//
// SCOPE — the second argument is the whole clinician TURN containing the sourceQuote, NOT the
// quote itself. See the long note on turnsContaining() below before narrowing or widening it.
function medicationsConsistent(text, clinicianTurn) {
  const inText = detectMedications(text)
  if (!inText.length) return true
  const inTurn = new Set(detectMedications(clinicianTurn).map((m) => m.generic))
  return inText.every((m) => inTurn.has(m.generic))
}

// Return every clinician turn that contains `quote` verbatim (case-insensitively).
//
// `clinicianText` is newline-joined per turn, so splitting on '\n' recovers the turns. A quote
// that matches only ACROSS a newline yields no containing turn and is therefore rejected —
// correctly: the extraction prompt requires the quote to be a substring of ONE clinician line
// and explicitly forbids joining two, so a straddling quote is a violated citation, not a
// traceable one. It also must not be allowed to buy itself a two-turn medication haystack.
//
// A quote repeated identically in two turns is ambiguous by construction — nothing in the
// payload says which occurrence the model meant — so all containing turns are returned and the
// caller accepts the item if ANY of them satisfies the guard. That is not a weakening: for the
// item to pass, the clinician must have said that drug in the same breath as that exact
// sentence at least once, which is precisely the property the guard exists to enforce.
function turnsContaining(clinicianText, quote) {
  const q = quote.toLowerCase()
  return (typeof clinicianText === 'string' ? clinicianText : '')
    .split('\n')
    .filter((turn) => turn.toLowerCase().includes(q))
}

/**
 * Parse the extractor's JSON defensively, then apply the guards that make this feature
 * safe. Mirrors parseLlmAnchors (pipeline.mjs) in spirit: tolerate fences and prose, and
 * drop anything whose claimed verbatim span does not actually occur in the source text.
 *
 * The substring guard is the most important mechanism in the whole feature, and the reason
 * the prompt demands a `sourceQuote` at all. Back-translation proves translate(X) ≈ X; it
 * proves NOTHING about whether X was faithfully extracted from the consultation. This does:
 * an item survives only if a literal, case-insensitive substring of what the CLINICIAN
 * actually said is presented alongside it. It is enforced in code rather than requested in
 * a prompt, so no amount of model drift weakens it.
 *
 * `clinicianText` must be the newline-joined ORIGINAL clinician utterances, one turn per line.
 * Patient turns are excluded on purpose — an instruction is something the clinician gave, and
 * quoting the patient back at themselves as an instruction is precisely the confusion we are
 * guarding against.
 *
 * GUARD 2 IS SCOPED TO THE CONTAINING TURN, AND THAT IS LOAD-BEARING IN BOTH DIRECTIONS.
 *
 * Scoping it to the sourceQuote alone was wrong, and failed on the most important line the
 * sheet can carry. A prescription is normally SPOKEN across two sentences — "I am prescribing
 * a topical hydrocortisone cream. Apply a thin layer to the rash twice a day for two weeks."
 * The natural quote for the dosing instruction is the second sentence, which does not contain
 * the drug name, so a correct item citing a real quote was being deleted and the sheet came
 * back with no medication on it at all. That is not an edge case; it is how prescribing sounds.
 *
 * Widening it to the whole of `clinicianText` would fix that and reintroduce a worse hazard.
 * A clinician says "I see you're already on warfarin" at minute two, and at minute nine says
 * "take it twice a day" about something else entirely. Full-transcript scope would happily
 * certify "Take warfarin twice a day" as traceable — a fabricated instruction about an
 * anticoagulant, printed, in the patient's own language, with our verification badge on it.
 * The turn is the unit that means "in this breath", and it is the only scope that rejects the
 * warfarin case while accepting the hydrocortisone one. Do not simplify this to the haystack.
 *
 * @returns {{items: Array<{category:string,text:string,sourceQuote:string}>, dropped:number,
 *   droppedDetail:{untraceable:number, medication:number}, droppedQuotes:string[]}}
 *   `dropped` is the total count of items the model produced that failed a guard, surfaced in
 *   the UI rather than swallowed — silently shrinking a clinical sheet would be worse than the
 *   fabrication it prevents. The two causes are NOT the same claim, so they are also broken
 *   out. Honest wording for each:
 *     - `untraceable` — "couldn't be traced to something you said" (no clinician turn contains
 *       the quoted text).
 *     - `medication`  — "named a medication you didn't mention in that part of the visit".
 *   A duplicate item is not counted in either: it is a repetition, not a failed instruction.
 *
 *   `droppedQuotes` carries the verbatim clinician speech behind MEDICATION-SCOPE drops only,
 *   so the clinician can see WHICH instruction is missing from the sheet they are about to hand
 *   a patient rather than just how many. A count alone is too thin for the most consequential
 *   possible omission.
 *
 *   Guard 1 quotes are deliberately NEVER included, and the asymmetry is the whole point. An
 *   item dropped by Guard 2 has already PASSED Guard 1, so its quote is proven verbatim
 *   clinician speech and echoing it back is safe. An item dropped by Guard 1 has no such proof:
 *   its quote is unverified model output that may be pure fabrication, and rendering it would
 *   hand the clinician invented text formatted as something they said — exactly the failure the
 *   guard exists to prevent, reintroduced through the error message. Never widen this to both.
 *
 *   The item `text` is never returned for either cause: that is the model's own composition,
 *   and distrusting it is why the item was dropped in the first place.
 */
export function parseHandoutItems(raw, clinicianText) {
  const nothing = {
    items: [],
    dropped: 0,
    droppedDetail: { untraceable: 0, medication: 0 },
    droppedQuotes: [],
  }
  if (typeof raw !== 'string') return nothing
  let candidate = raw.replace(/```(?:json)?/gi, '').trim()
  const first = candidate.indexOf('[')
  const last = candidate.lastIndexOf(']')
  if (first === -1 || last <= first) return nothing
  candidate = candidate.slice(first, last + 1)
  let parsed
  try {
    parsed = JSON.parse(candidate)
  } catch {
    return nothing
  }
  if (!Array.isArray(parsed)) return nothing

  const items = []
  const seen = new Set()
  let untraceable = 0
  let medication = 0
  // Guard 2 drops only — see the note above on why Guard 1 quotes must never appear here.
  const droppedQuotes = []
  const seenQuotes = new Set()

  for (const item of parsed) {
    const text = typeof item?.text === 'string' ? item.text.trim() : ''
    const sourceQuote = typeof item?.sourceQuote === 'string' ? item.sourceQuote.trim() : ''
    // An unknown category is a formatting slip, not a safety problem: keep the item and
    // file it under 'other' rather than discarding a real instruction over a bad label.
    const category = CATEGORIES.has(item?.category) ? item.category : 'other'

    if (!text || !sourceQuote) {
      untraceable++
      continue
    }

    // Guard 1 — the quote occurs verbatim inside a SINGLE clinician turn. One lookup serves
    // both guards: the turns it returns are also the only legitimate scope for Guard 2.
    const turns = turnsContaining(clinicianText, sourceQuote)
    if (!turns.length) {
      untraceable++
      continue
    }

    // Guard 2 — the model did not introduce a drug the clinician never said in that breath.
    if (!turns.some((turn) => medicationsConsistent(text, turn))) {
      medication++
      // Safe to echo: this quote cleared Guard 1 immediately above, so it is real clinician
      // speech. Deduped case-insensitively and capped — this is a "here is what is missing"
      // hint, not a log; a wall of quotes would bury the one that matters.
      const qKey = sourceQuote.toLowerCase()
      if (droppedQuotes.length < MAX_DROPPED_QUOTES && !seenQuotes.has(qKey)) {
        seenQuotes.add(qKey)
        droppedQuotes.push(sourceQuote)
      }
      continue
    }

    const key = normText(text)
    if (!key || seen.has(key)) continue // a duplicate is not a dropped instruction
    seen.add(key)
    items.push({ category, text, sourceQuote })
    if (items.length >= MAX_ITEMS) break
  }

  return {
    items,
    dropped: untraceable + medication,
    droppedDetail: { untraceable, medication },
    droppedQuotes,
  }
}

// ---------------------------------------------------------------------------
// buildVisitSummary
// ---------------------------------------------------------------------------

// Bounded-concurrency map, preserving input order. 12 items × 3 sequential model calls would
// be minutes serially; 4 at a time keeps the single blocking POST in the 15-25s range the
// clinician is already waiting on a spinner for, without hammering the upstream rate limit.
async function mapWithConcurrency(list, limit, fn) {
  const out = new Array(list.length)
  let cursor = 0
  const worker = async () => {
    for (;;) {
      const i = cursor++
      if (i >= list.length) return
      out[i] = await fn(list[i], i)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, list.length) }, worker))
  return out
}

// Brand-name flags for one handout line. Reuses the exact {type,term,generic,side,note}
// shape buildMedicationsPayload emits in the pipeline so the client's existing medication
// types line up with no new shape to maintain. Brands are the risky case on a printed
// sheet in particular: it leaves the building, and brand names are region-specific, so a
// patient filling it elsewhere needs the generic printed beside it.
function brandFlags(text, translation) {
  const flags = []
  const seen = new Set()
  const scan = (value, side) => {
    if (!value) return
    for (const m of detectMedications(value)) {
      if (!m.isBrand || seen.has(m.term.toLowerCase())) continue
      seen.add(m.term.toLowerCase())
      flags.push({
        type: 'brand',
        term: m.term,
        generic: m.generic,
        side,
        note: `"${m.term}" is a region-specific brand name (generic: ${m.generic}).`,
      })
    }
  }
  scan(text, 'source')
  scan(translation, 'translation')
  return flags
}

/**
 * Extract the clinician's take-home instructions from a consultation, then push each
 * surviving line through the same translate → blind back-translate → judge chain the spoken
 * turns go through, so the printed sheet inherits the guarantee the product claims for speech.
 *
 * `transcript` is [{ speaker, lang, text }] of DELIVERED exchanges, each carrying the
 * ORIGINAL text in the speaker's own language.
 */
export async function buildVisitSummary({ transcript, clinicianLang, patientLang, specialty, signal }) {
  // The haystack for the substring guard: clinician turns only, originals only, joined with
  // newlines. Built here (not in the parser) so the parser stays a pure function over it.
  const clinicianText = transcript
    .filter((t) => t.speaker === 'clinician')
    .map((t) => t.text)
    .join('\n')

  const generatedAt = new Date().toISOString()
  const empty = {
    clinicianLang,
    patientLang,
    generatedAt,
    dropped: 0,
    droppedDetail: { untraceable: 0, medication: 0 },
    droppedQuotes: [],
    items: [],
  }
  if (!clinicianText.trim()) return empty

  const raw = await chat({
    model: HANDOUT_MODEL,
    messages: visitSummaryMessages({ transcript, clinicianLang, specialty }),
    temperature: 0, // extraction, not composition: nothing here benefits from sampling
    maxTokens: tokenBudget(clinicianText.length + 2000),
    signal,
  })

  const { items, dropped, droppedDetail, droppedQuotes } = parseHandoutItems(raw, clinicianText)
  if (!items.length) return { ...empty, dropped, droppedDetail, droppedQuotes }

  const verified = await mapWithConcurrency(items, VERIFY_CONCURRENCY, async (item, i) => {
    let result
    try {
      result = await verifyTranslate({
        text: item.text,
        sourceLang: clinicianLang,
        targetLang: patientLang,
        specialty,
        signal,
      })
    } catch (err) {
      // A client disconnect or timeout must abort the whole request, not silently produce a
      // half-verified sheet — let those propagate. Anything else degrades this ONE line to
      // unverified rather than losing the other eleven.
      if (signal?.aborted || err?.timeout) throw err
      console.error('[handout] line verification failed:', err)
      result = {
        translation: null,
        backTranslation: null,
        score: null,
        issues: [{ type: 'other', detail: 'This line could not be translated or verified.' }],
        summary: '',
      }
    }
    return {
      id: `item-${i + 1}`,
      category: item.category,
      text: item.text,
      sourceQuote: item.sourceQuote,
      translation: result.translation,
      backTranslation: result.backTranslation,
      score: result.score,
      issues: result.issues,
      // Fail safe: a null score (unparseable verdict, or a line that failed outright) can
      // never satisfy this, so anything unproven lands on the review-required side.
      verified: result.score !== null && result.score >= CONFIDENCE_THRESHOLD,
      medicationFlags: brandFlags(item.text, result.translation),
    }
  })

  return { clinicianLang, patientLang, generatedAt, dropped, droppedDetail, droppedQuotes, items: verified }
}
