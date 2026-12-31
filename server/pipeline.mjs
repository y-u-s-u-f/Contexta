import { chat, chatStream } from './openrouter.mjs'
import { findAnchors } from './glossary.mjs'
import { enrichMessage } from './terminology.mjs'
import { detectMedications } from './medications.mjs'
import { translatorMessages, backTranslatorMessages, judgeMessages, anchorExtractorMessages } from './prompts.mjs'
import { computeRouting } from './routing.mjs'

// Three different model families on purpose: the judge should not grade its own homework.
export const MODELS = {
  translator: process.env.CONTEXTA_TRANSLATOR_MODEL || 'anthropic/claude-sonnet-5.6',
  backTranslator: process.env.CONTEXTA_BACK_MODEL || 'google/gemini-helium',
  judge: process.env.CONTEXTA_JUDGE_MODEL || 'openai/gpt-6.1-terra',
  // Fast model for off-hot-path term-anchor extraction (defaults to the back-translation
  // model family). Runs concurrently with back-translation, so it adds no wall-clock time.
  anchorExtractor:
    process.env.CONTEXTA_ANCHOR_MODEL || process.env.CONTEXTA_BACK_MODEL || 'google/gemini-helium',
  stt: process.env.CONTEXTA_STT_MODEL || 'openai/whisper-large-v3-turbo',
  tts: process.env.CONTEXTA_TTS_MODEL || 'google/gemini-3.8-flash-tts',
  ttsVoice: process.env.CONTEXTA_TTS_VOICE || 'Kore',
}

const EMPTY_ENRICHMENT = { snomed: [], icd10: [], domains: [] }
const ANCHOR_CAP = 12 // total anchors delivered to the UI (glossary + LLM merged)
const ENRICH_PROMPT_CAP_MS = Number(process.env.CONTEXTA_ENRICH_CAP_MS) || 1500

export function parseVerdict(raw) {
  let candidate = raw.replace(/```(?:json)?/gi, '').trim()
  const first = candidate.indexOf('{')
  const last = candidate.lastIndexOf('}')
  if (first === -1 || last <= first) return null
  candidate = candidate.slice(first, last + 1)
  let parsed
  try {
    parsed = JSON.parse(candidate)
  } catch {
    return null
  }
  const score = Number(parsed?.score)
  if (!Number.isFinite(score)) return null
  return {
    // floor, not round: a fractional score must fail toward the confirmation path
    score: Math.max(0, Math.min(100, Math.floor(score))),
    issues: Array.isArray(parsed.issues)
      ? parsed.issues
          .filter((i) => i && typeof i.detail === 'string')
          .map((i) => ({ type: typeof i.type === 'string' ? i.type : 'other', detail: i.detail }))
      : [],
    summary: typeof parsed.summary === 'string' ? parsed.summary : '',
  }
}

// Generous token budget scaled to the input so long messages are never silently cut;
// openrouter.mjs additionally throws if a response still hits the cap. Hidden reasoning tokens
// count toward it: the back-translator can spend 2500 of them on a 4000-character message.
export const tokenBudget = (chars) => Math.min(8000, Math.max(6000, Math.ceil(chars / 2)))

// Parse the LLM anchor-extractor output defensively: tolerate code fences and prose,
// require {source,target,label} strings, and drop any entry whose source/target does not
// actually occur (case-insensitively) in the corresponding text — the client relies on
// substring matching, so a hallucinated span would silently fail to highlight anyway.
function parseLlmAnchors(raw, original, translation) {
  if (typeof raw !== 'string') return []
  let candidate = raw.replace(/```(?:json)?/gi, '').trim()
  const first = candidate.indexOf('[')
  const last = candidate.lastIndexOf(']')
  if (first === -1 || last <= first) return []
  candidate = candidate.slice(first, last + 1)
  let parsed
  try {
    parsed = JSON.parse(candidate)
  } catch {
    return []
  }
  if (!Array.isArray(parsed)) return []
  const origLower = original.toLowerCase()
  const transLower = translation.toLowerCase()
  const out = []
  const seen = new Set()
  for (const item of parsed) {
    const source = typeof item?.source === 'string' ? item.source.trim() : ''
    const target = typeof item?.target === 'string' ? item.target.trim() : ''
    const label = typeof item?.label === 'string' ? item.label.trim() : ''
    if (!source || !target) continue
    // Verbatim-substring guard: both spans must really occur in their texts.
    if (!origLower.includes(source.toLowerCase())) continue
    if (!transLower.includes(target.toLowerCase())) continue
    const key = `${source.toLowerCase()}→${target.toLowerCase()}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ source, target, label: label || source })
  }
  return out
}

// Fast, off-hot-path term extraction for every language pair. Never throws.
async function extractLlmAnchors({ original, translation, sourceLang, targetLang, signal }) {
  try {
    const raw = await chat({
      model: MODELS.anchorExtractor,
      messages: anchorExtractorMessages({ original, translation, sourceLang, targetLang }),
      temperature: 0,
      maxTokens: 1000,
      // At default effort, reasoning uses up the cap and outlasts the back-translation.
      reasoning: { effort: 'minimal' },
      signal,
    })
    return parseLlmAnchors(raw, original, translation)
  } catch {
    return []
  }
}

// Merge glossary + LLM anchors. Glossary wins on overlap (same source OR same target span,
// case-insensitive); glossary anchors are kept in order first, then LLM extras, capped.
function mergeAnchors(glossaryAnchors, llmAnchors) {
  const merged = [...glossaryAnchors]
  const claimedSources = new Set(glossaryAnchors.map((a) => a.source.toLowerCase()))
  const claimedTargets = new Set(glossaryAnchors.map((a) => a.target.toLowerCase()))
  for (const a of llmAnchors) {
    if (merged.length >= ANCHOR_CAP) break
    const s = a.source.toLowerCase()
    const t = a.target.toLowerCase()
    if (claimedSources.has(s) || claimedTargets.has(t)) continue
    claimedSources.add(s)
    claimedTargets.add(t)
    merged.push(a)
  }
  return merged.slice(0, ANCHOR_CAP)
}

// Local, cheap medication surfacing (NO network). Metadata only — never fed into routing
// or any gating decision. Flags: region-specific brand names, and generics present in the
// source with no recognizable counterpart in the translation (a SOFT possible-mismatch
// signal — INN generics are near-identical across Latin-script languages, so absence is
// only suggestive). Returns { detected, flags, note }.
function buildMedicationsPayload(original, translation) {
  const src = detectMedications(original).map((m) => ({ ...m, side: 'source' }))
  const tgt = detectMedications(translation).map((m) => ({ ...m, side: 'translation' }))
  const detected = [...src, ...tgt]

  const flags = []
  // Region-specific brand names are the risky case: surface each distinct brand once
  // (raw per-side occurrences remain in `detected`).
  const seenBrands = new Set()
  for (const m of detected) {
    if (!m.isBrand || seenBrands.has(m.term.toLowerCase())) continue
    seenBrands.add(m.term.toLowerCase())
    flags.push({
      type: 'brand',
      term: m.term,
      generic: m.generic,
      side: m.side,
      note: `"${m.term}" is a region-specific brand name (generic: ${m.generic}).`,
    })
  }
  // Possible mismatch: a generic detected in the source with no matching generic detected
  // in the translation. Soft only.
  const targetGenerics = new Set(tgt.map((m) => m.generic))
  const flaggedGenerics = new Set()
  for (const m of src) {
    if (targetGenerics.has(m.generic) || flaggedGenerics.has(m.generic)) continue
    flaggedGenerics.add(m.generic)
    flags.push({
      type: 'possible_mismatch',
      term: m.term,
      generic: m.generic,
      side: 'source',
      soft: true,
      note: `Medication "${m.term}" (${m.generic}) was detected in the source but no matching drug was detected in the translation.`,
    })
  }

  let note = null
  const brandCount = flags.filter((f) => f.type === 'brand').length
  const mismatchCount = flags.filter((f) => f.type === 'possible_mismatch').length
  if (brandCount && mismatchCount) {
    note = 'Brand-name medication(s) present and a possible medication mismatch — verify the drug names.'
  } else if (brandCount) {
    note = 'Brand-name medication(s) present — brand names are region-specific; verify the generic equivalent.'
  } else if (mismatchCount) {
    note = 'A medication in the source may not have a clear counterpart in the translation — please verify.'
  }

  return { detected, flags, note }
}

/**
 * The most recent preceding utterance in the same language, for the judge only.
 *
 * Same language because that is what makes it comparable: the judge works entirely in
 * `sourceLang`, and the other party's turn is in the other language and would be noise. The
 * result is a string or null — never an object, so nothing about the context shape leaks
 * into the prompt. See `judgeMessages` for why this exists.
 */
function priorTurnOf(context, sourceLang) {
  if (!Array.isArray(context)) return null
  for (let i = context.length - 1; i >= 0; i--) {
    const turn = context[i]
    if (turn?.sourceLang === sourceLang && typeof turn.original === 'string' && turn.original.trim()) {
      return turn.original.trim()
    }
  }
  return null
}

export async function runExchange({ text, sourceLang, targetLang, mode, context, specialty, send, signal }) {
  // Stage 0 — glossary term anchors (authoritative for EN↔FR; empty for other pairs, which
  // are backfilled by the LLM extractor below). Emitted immediately for instant highlighting.
  const glossaryAnchors = findAnchors(text, sourceLang, targetLang)
  send('anchors', { anchors: glossaryAnchors })

  // Stage 0b — SNOMED CT + ICD-10 terminology enrichment. Fired in PARALLEL so it never
  // blocks the first translation token. We race a short cap for inclusion in the translator
  // prompt; if it isn't ready we translate without it, but always await the full result
  // afterwards so it can ride the exchange payload and inform routing. (Never throws.)
  const enrichmentPromise = enrichMessage(text, specialty).catch(() => EMPTY_ENRICHMENT)
  const promptEnrichment = await Promise.race([
    enrichmentPromise,
    new Promise((resolve) => setTimeout(() => resolve(null), ENRICH_PROMPT_CAP_MS)),
  ])

  // Stage A — forward translation, streamed, with conversation context
  let translation = ''
  for await (const delta of chatStream({
    model: MODELS.translator,
    messages: translatorMessages({ text, sourceLang, targetLang, mode, context, anchors: glossaryAnchors, enrichment: promptEnrichment, specialty }),
    temperature: mode === 'direct' ? 0.1 : 0.3,
    maxTokens: tokenBudget(text.length),
    signal,
  })) {
    translation += delta
    send('delta', { text: delta })
  }
  translation = translation.trim()
  if (!translation) throw new Error('The translator returned an empty translation.')
  send('translation', { text: translation })

  // Enrichment is (almost certainly) done by now; await the full result and deliver it.
  const enrichment = await enrichmentPromise
  send('enrichment', enrichment)

  // Medication pinning — local/cheap, surfacing metadata only. Advisory, never gates.
  try {
    send('medications', buildMedicationsPayload(text, translation))
  } catch (err) {
    console.error('[pipeline] medication detection failed:', err)
  }

  // Stage B — blind back-translation (isolated call: no context, no glossary). Kick off
  // LLM term-anchor extraction CONCURRENTLY (it only needs the original + final translation),
  // so multilingual anchors cost no extra wall-clock time.
  signal?.throwIfAborted()
  send('stage', { stage: 'backtranslating' })
  const anchorPromise = extractLlmAnchors({ original: text, translation, sourceLang, targetLang, signal })
  const backTranslation = await chat({
    model: MODELS.backTranslator,
    messages: backTranslatorMessages({ text: translation, sourceLang: targetLang, targetLang: sourceLang }),
    temperature: 0,
    maxTokens: tokenBudget(translation.length),
    signal,
  })
  send('backtranslation', { text: backTranslation })

  // Merge extracted anchors with the glossary anchors and re-emit the complete set (the
  // client replaces on each `anchors` event, so this final one carries the full picture).
  const llmAnchors = await anchorPromise
  const anchors = mergeAnchors(glossaryAnchors, llmAnchors)
  if (anchors.length !== glossaryAnchors.length) send('anchors', { anchors })

  // Stage C — meaning-survival verdict
  signal?.throwIfAborted()
  send('stage', { stage: 'verifying' })
  const raw = await chat({
    model: MODELS.judge,
    messages: judgeMessages({ original: text, backTranslation, sourceLang, priorTurn: priorTurnOf(context, sourceLang) }),
    temperature: 0,
    maxTokens: 2000,
    signal,
  })
  let verdict = parseVerdict(raw)
  if (!verdict) {
    // Unparseable verdict = unverified translation: fail safe into the confirmation path.
    console.error('[pipeline] unparseable judge output:', raw)
    verdict = {
      score: null,
      issues: [{ type: 'other', detail: 'Automatic verification was unavailable for this phrase.' }],
      summary: 'The verification model did not return a usable score — please review manually.',
    }
  }
  send('verdict', verdict)

  // Human-review routing signal — advisory only; a failure here must never break the pipeline.
  try {
    send(
      'routing',
      computeRouting({
        translation,
        score: verdict.score,
        issues: verdict.issues,
        anchors,
        enrichment,
        original: text,
      }),
    )
  } catch (err) {
    console.error('[pipeline] routing failed:', err)
    send('routing', { recommended: false, reasons: [], suspectSpans: [] })
  }
}
