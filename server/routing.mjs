// Human-review routing signal: a deterministic, advisory layer computed after the
// judge verdict. It flags exchanges a clinician should double-check (low confidence,
// medication/dosage language) and pinpoints suspect character spans in the translation.

const CONFIDENCE_THRESHOLD = 90 // must match src/lib/types.ts and server/index.mjs

// --- pharmacy / dosage language --------------------------------------------------------
// Unicode lookarounds instead of \b: \b breaks on accented letters (French).
const B_START = '(?<![\\p{L}\\p{N}])'
const B_END = '(?![\\p{L}\\p{N}])'
const rx = (body, flags = 'giu') => new RegExp(`${B_START}(?:${body})${B_END}`, flags)

const PHARMACY_PATTERNS = [
  // number + unit: "500 mg", "5ml", "0,5 g", "10 IU", "20 unités"
  rx('\\d+(?:[.,]\\d+)?\\s*(?:mg|mcg|[µμ]g|g|ml|cc|iu|ui|units?|unit[ée]s?)'),
  // standalone unambiguous dosage units (bare "g"/"units" alone would be too noisy)
  rx('mg|mcg|[µμ]g|ml|cc'),
  // frequency — English
  rx('(?:once|twice|three\\s+times|four\\s+times)\\s+(?:a\\s+day|daily|per\\s+day)'),
  rx('every\\s+\\d+\\s+hours?'),
  // frequency — French
  rx('(?:une|deux|trois|quatre|\\d+)\\s+fois\\s+par\\s+jour'),
  rx('toutes\\s+les\\s+\\d+\\s+heures'),
  rx('matin\\s+et\\s+soir'),
  // Latin sig abbreviations: uppercase-only, like glossary abbreviation matching
  // ("bid" is an ordinary English word).
  rx('BID|TID|QID|PRN', 'gu'),
  // routes of administration
  rx('by\\s+mouth|orally|injections?|subcutaneous(?:ly)?|intravenous(?:ly)?'),
  rx("par\\s+voie\\s+orale|par\\s+la\\s+bouche|sous[-\\s]cutan[ée]e?s?|intraveineuse?s?|[àa]\\s+jeun"),
]

function findPharmacySpans(text) {
  const spans = []
  for (const re of PHARMACY_PATTERNS) {
    for (const m of text.matchAll(re)) {
      spans.push({ start: m.index, end: m.index + m[0].length, reason: 'pharmacy' })
    }
  }
  return spans
}

// --- enrichment-based medication signal -------------------------------------------------
const PHARMA_RE = /pharma|drug|medic|substance/i

// ICD-10 drug-related ranges: T36–T50 (poisoning by drugs), Y40–Y59 (adverse effects of
// drugs), Z79 (long-term drug therapy), F10–F19 (psychoactive substance use).
function icdCodeIsDrugRelated(code) {
  const m = String(code || '').toUpperCase().match(/^([TYZF])(\d{2})/)
  if (!m) return false
  const n = Number(m[2])
  if (m[1] === 'T') return n >= 36 && n <= 50
  if (m[1] === 'Y') return n >= 40 && n <= 59
  if (m[1] === 'Z') return n === 79
  return n >= 10 && n <= 19 // F
}

function enrichmentSignalsPharmacy(enrichment) {
  if (!enrichment) return false
  const { snomed = [], icd10 = [], domains = [] } = enrichment
  if (domains.some((d) => PHARMA_RE.test(d))) return true
  for (const s of snomed) {
    if (PHARMA_RE.test(s?.term || '')) return true
    if ((s?.hierarchyPath || []).some((h) => PHARMA_RE.test(h))) return true
  }
  for (const i of icd10) {
    if (icdCodeIsDrugRelated(i?.code) || PHARMA_RE.test(i?.term || '')) return true
  }
  return false
}

// --- span helpers -----------------------------------------------------------------------
// Case-insensitive, apostrophe-tolerant search for a term in the translation.
// Returns [start, end] or null. Never fabricates offsets.
function locate(translation, term) {
  if (!term) return null
  const escaped = term
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    .replace(/['’]/g, "['’]")
  const m = new RegExp(escaped, 'iu').exec(translation)
  return m ? [m.index, m.index + m[0].length] : null
}

// Extract phrases quoted inside an issue detail: "…", '…', «…», “…”.
function quotedPhrases(detail) {
  const phrases = []
  const re = /"([^"]+)"|'([^']+)'|«\s*([^»]+?)\s*»|“([^”]+)”|‘([^’]+)’/g
  for (const m of String(detail || '').matchAll(re)) {
    const phrase = (m[1] ?? m[2] ?? m[3] ?? m[4] ?? m[5] ?? '').trim()
    if (phrase) phrases.push(phrase)
  }
  return phrases
}

// Merge overlapping spans: union the extent, first (earliest) reason wins,
// suggestions concatenate.
function mergeSpans(spans) {
  const sorted = [...spans].sort((a, b) => a.start - b.start || a.end - b.end)
  const merged = []
  for (const span of sorted) {
    const last = merged[merged.length - 1]
    if (last && span.start < last.end) {
      last.end = Math.max(last.end, span.end)
      if (span.suggestion && span.suggestion !== last.suggestion) {
        last.suggestion = last.suggestion ? `${last.suggestion}; ${span.suggestion}` : span.suggestion
      }
    } else {
      merged.push({ ...span })
    }
  }
  return merged
}

// --- public entry point -----------------------------------------------------------------
// Returns { recommended, reasons, suspectSpans }. Pure and synchronous; every span is a
// valid [start, end) index pair into `translation`.
export function computeRouting({ translation, score, issues, anchors, enrichment, original }) {
  const text = typeof translation === 'string' ? translation : ''
  const reasons = []
  const spans = []

  // low_confidence: same semantics as the needs_confirmation gate — null (unverifiable)
  // or below the threshold.
  if (score === null || score === undefined || Number(score) < CONFIDENCE_THRESHOLD) {
    reasons.push('low_confidence')
  }

  // pharmacy_terms: dosage/frequency/route language in original OR translation, or a
  // medication signal from SNOMED/ICD-10 enrichment.
  const translationPharmacy = findPharmacySpans(text)
  const originalPharmacy = typeof original === 'string' ? findPharmacySpans(original) : []
  if (translationPharmacy.length || originalPharmacy.length || enrichmentSignalsPharmacy(enrichment)) {
    reasons.push('pharmacy_terms')
  }
  spans.push(...translationPharmacy)

  // Glossary anchors whose expected target-language term did not survive translation.
  for (const anchor of anchors || []) {
    if (!anchor?.target || locate(text, anchor.target)) continue
    // Best-effort location of the concept: the untranslated source term left in place.
    const at = locate(text, anchor.source)
    if (at) {
      spans.push({ start: at[0], end: at[1], reason: 'anchor_mismatch', suggestion: anchor.target })
    }
    // Absent entirely → no span (spans must always index into the translation).
  }

  // Judge issues that quote a phrase found verbatim in the translation.
  for (const issue of issues || []) {
    for (const phrase of quotedPhrases(issue?.detail)) {
      const at = locate(text, phrase)
      if (at) spans.push({ start: at[0], end: at[1], reason: 'judge_issue', suggestion: issue.detail })
    }
  }

  return {
    recommended: reasons.length > 0,
    reasons,
    suspectSpans: mergeSpans(spans),
  }
}
