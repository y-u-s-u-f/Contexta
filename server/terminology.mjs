// Terminology enrichment: scope each message to its clinical domain so the forward
// translator disambiguates polysemous terms correctly.
//
// Two sources, both hit with plain `fetch` (no SDKs), both cached, both best-effort:
//   - SNOMED CT  via NCBO BioPortal search + ancestors  (term -> concept + hierarchy)
//   - ICD-10     via a local supplement (term -> code)   + WHO ICD API (code -> title)
//
// The WHO ICD-10 API has no working free-text search, so the local supplement is the
// term->code path and the WHO API only validates/enriches a code's authoritative title.
//
// Everything degrades gracefully: if a network call fails or a key is missing, that
// source is simply skipped and the pipeline continues without enrichment.

import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

const BIOPORTAL_KEY = process.env.CONTEXTA_BIOONTOLOGY_KEY || '1f88e4bf-05c3-4cb3-81d4-1f6ce5c6fb3a'
const ICD_CLIENT_ID =
  process.env.CONTEXTA_ICD_CLIENT_ID ||
  '821a9494-c76d-453b-a627-0f727f51231e_99ac909f-8047-4b9c-8392-a6a8dd549e26'
const ICD_CLIENT_SECRET = process.env.CONTEXTA_ICD_CLIENT_SECRET || 'S2/UZEsui9Gw0k/jraSgtKKpGn0UfZ1dv7bvSfkkROU='

const BIOPORTAL_SEARCH = 'https://data.bioontology.org/search'
// The goal doc's WHO URLs are stale — these are the endpoints that actually respond.
const WHO_TOKEN_URL = 'https://icdaccessmanagement.who.int/connect/token'
const WHO_ICD10_RELEASE = 'https://id.who.int/icd/release/10/2019'

const NET_TIMEOUT_MS = Number(process.env.CONTEXTA_NET_TIMEOUT_MS) || 2000 // enrichment sits in the hot path; never let it stall a translation
const MAX_SNOMED_QUERIES = 8 // cap network fan-out per message

// --- tiny LRU (insertion-ordered Map: delete+set on hit, evict oldest on overflow) ----
function createLru(max = 500) {
  const map = new Map()
  return {
    get(key) {
      if (!map.has(key)) return undefined
      const v = map.get(key)
      map.delete(key)
      map.set(key, v)
      return v
    },
    set(key, v) {
      if (map.has(key)) map.delete(key)
      map.set(key, v)
      if (map.size > max) map.delete(map.keys().next().value)
    },
  }
}

const snomedCache = createLru(500) // term -> concept | null
const ancestorCache = createLru(500) // ancestors-url -> string[]
const whoTitleCache = createLru(500) // code -> title | null

async function fetchJson(url, opts = {}) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), NET_TIMEOUT_MS)
  try {
    const res = await fetch(url, { ...opts, signal: controller.signal })
    if (!res.ok) return null
    return await res.json()
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

// --- SNOMED CT (NCBO BioPortal) --------------------------------------------------------
const conceptIdOf = (iri) => (typeof iri === 'string' ? iri.split('/').pop() : '')

// Highest-level "narrowing" signal: map the concept's own words + ancestor labels to a
// clinical specialty. Deterministic and clean, vs. SNOMED's very general top ancestors.
// Leading \b anchors to a word start; NO trailing \b, so stems match inside longer words
// ("diabet" in "diabetes", "cardio" in "cardiovascular", "respirat" in "respiratory").
const DOMAIN_RULES = [
  ['Cardiology', /\b(heart|cardiac|cardio|myocard|coronary|aort|atrial|ventric|angina|arrhythmia|hypertens|isch(a)?emic heart)/i],
  ['Pulmonology', /\b(lung|pulmonary|respirat|bronch|pneumon|asthma|copd|pleura|dyspn)/i],
  ['Gastroenterology', /\b(stomach|gastric|gastro|intestin|bowel|hepat|liver|colon|pancrea|biliary|esophag|oesophag)/i],
  ['Endocrinology', /\b(diabet|thyroid|insulin|glycaem|glycem|endocrine|adrenal|pituitary|hormone)/i],
  ['Neurology', /\b(brain|neuro|cerebr|seizure|epilep|stroke|migrain|nerve|spinal cord|parkinson)/i],
  ['Psychiatry', /\b(depress|anxiet|psychiat|mental|psychos|bipolar|schizophren|mood)/i],
  ['Nephrology', /\b(kidney|renal|nephro|urin|dialysis)/i],
  ['Musculoskeletal', /\b(bone|fracture|joint|muscle|arthr|skelet|tendon|ligament|osteo)/i],
  ['Dermatology', /\b(skin|dermat|rash|eczema|psorias|cutaneous)/i],
  ['Infectious disease', /\b(infection|infectious|sepsis|bacter|viral|virus|influenza|covid|tuberculos)/i],
  ['Oncology', /\b(cancer|tumou?r|malignan|carcinoma|neoplasm|oncolog|metasta)/i],
  ['Obstetrics & gynecology', /\b(pregnan|obstetric|gynaec|gynec|uterus|ovar|menstru|cervix)/i],
  ['Hematology', /\b(anaemi|anemi|haemat|hemat|clot|thrombo|platelet|leukaem|leukem)/i],
]

function domainsFor(text) {
  const found = []
  for (const [name, re] of DOMAIN_RULES) if (re.test(text) && !found.includes(name)) found.push(name)
  return found
}

// Normalize an incoming specialty to a canonical DOMAIN_RULES name (case/whitespace
// tolerant). Returns the canonical string, or null for "General"/absent/unknown — in
// which case the caller does a full, unscoped lookup exactly as before.
const CANONICAL_SPECIALTIES = new Map(DOMAIN_RULES.map(([name]) => [name.toLowerCase(), name]))
const SPECIALTY_RE = new Map(DOMAIN_RULES.map(([name, re]) => [name, re]))
export function canonicalSpecialty(specialty) {
  if (typeof specialty !== 'string') return null
  return CANONICAL_SPECIALTIES.get(specialty.trim().replace(/\s+/g, ' ').toLowerCase()) ?? null
}

async function fetchAncestorLabels(ancestorsUrl) {
  if (!ancestorsUrl) return []
  const cached = ancestorCache.get(ancestorsUrl)
  if (cached !== undefined) return cached
  const sep = ancestorsUrl.includes('?') ? '&' : '?'
  const data = await fetchJson(`${ancestorsUrl}${sep}apikey=${BIOPORTAL_KEY}`)
  const labels = Array.isArray(data)
    ? data
        .map((a) => a?.prefLabel)
        .filter((l) => typeof l === 'string' && l !== 'SNOMED CT Concept')
    : []
  // General -> specific, deduped, capped: a readable clinical lineage for the prompt.
  const path = [...new Set(labels)].reverse().slice(-6)
  ancestorCache.set(ancestorsUrl, path)
  return path
}

// Returns { conceptId, preferredTerm, synonyms, definitions, hierarchyPath } | null
async function lookupSnomed(term) {
  const key = term.toLowerCase()
  const cached = snomedCache.get(key)
  if (cached !== undefined) return cached

  // Exact-match only: we would rather miss a term than inject a fuzzy, off-topic concept
  // into the translator prompt. Recall gaps are backfilled by ICD-10 + MeSH anchors.
  const url = `${BIOPORTAL_SEARCH}?q=${encodeURIComponent(term)}&ontologies=SNOMEDCT&include=prefLabel,synonym,definition&require_exact_match=true&pagesize=1&apikey=${BIOPORTAL_KEY}`
  const data = await fetchJson(url)
  const hit = data?.collection?.[0]
  if (!hit?.prefLabel) {
    snomedCache.set(key, null)
    return null
  }

  const hierarchyPath = await fetchAncestorLabels(hit.links?.ancestors)
  const concept = {
    conceptId: conceptIdOf(hit['@id']),
    preferredTerm: hit.prefLabel,
    synonyms: Array.isArray(hit.synonym) ? hit.synonym : [],
    definitions: Array.isArray(hit.definition) ? hit.definition : [],
    hierarchyPath,
  }
  snomedCache.set(key, concept)
  return concept
}

// --- ICD-10 (local supplement + WHO ICD API) ------------------------------------------
const HERE = path.dirname(fileURLToPath(import.meta.url))

// Keyword -> {code, title}, longest keyword first so specific phrases win. Built once.
const icdIndex = (() => {
  try {
    const raw = fs.readFileSync(path.join(HERE, 'icd10-ca-supplement.json'), 'utf8')
    const parsed = JSON.parse(raw)
    const entries = []
    for (const entry of parsed?.codes ?? []) {
      if (!entry?.code || !Array.isArray(entry.keywords)) continue
      // Derive the entry's specialties from the SAME domain regexes used everywhere else,
      // so scoping stays in sync with domainsFor and needs no hand-curation.
      const specialties = domainsFor(`${entry.title || ''} ${entry.keywords.join(' ')}`)
      for (const kw of entry.keywords) {
        if (typeof kw === 'string' && kw.trim()) {
          entries.push({ keyword: kw.toLowerCase().trim(), code: entry.code, title: entry.title || '', specialties })
        }
      }
    }
    entries.sort((a, b) => b.keyword.length - a.keyword.length)
    return entries
  } catch (err) {
    console.warn('[terminology] ICD-10-CA supplement unavailable:', err.message)
    return []
  }
})()

let whoTokenPromise = null
let whoToken = null
let whoTokenExpiry = 0

async function getWhoToken() {
  if (whoToken && Date.now() < whoTokenExpiry) return whoToken
  if (whoTokenPromise) return whoTokenPromise
  whoTokenPromise = (async () => {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), NET_TIMEOUT_MS)
    try {
      const res = await fetch(WHO_TOKEN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: ICD_CLIENT_ID,
          client_secret: ICD_CLIENT_SECRET,
          grant_type: 'client_credentials',
          scope: 'icdapi_access',
        }),
        signal: controller.signal,
      })
      if (!res.ok) return null
      const data = await res.json()
      whoToken = data?.access_token ?? null
      // Refresh a minute early to avoid using a token that expires mid-request.
      whoTokenExpiry = Date.now() + Math.max(0, (Number(data?.expires_in) || 3600) - 60) * 1000
      return whoToken
    } catch {
      return null
    } finally {
      clearTimeout(timer)
      whoTokenPromise = null
    }
  })()
  return whoTokenPromise
}

// Best-effort: fetch the authoritative WHO title for a base ICD-10 code. Codes with
// CA/CM-specific subdivisions won't exist in the WHO release and simply fall back.
async function whoTitleFor(code) {
  const cached = whoTitleCache.get(code)
  if (cached !== undefined) return cached
  const token = await getWhoToken()
  if (!token) return null
  const data = await fetchJson(`${WHO_ICD10_RELEASE}/${encodeURIComponent(code)}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
      'API-Version': 'v2',
      'Accept-Language': 'en',
    },
  })
  const title = typeof data?.title?.['@value'] === 'string' ? data.title['@value'] : null
  whoTitleCache.set(code, title)
  return title
}

// Longest-keyword-first scan of the supplement against the message; one hit per code.
// When `specialty` is set, only entries tagged with that specialty are considered.
function lookupIcdLocal(lowerText, specialty = null) {
  const hits = []
  const seenCodes = new Set()
  const claimed = []
  for (const { keyword, code, title, specialties } of icdIndex) {
    if (seenCodes.has(code)) continue
    if (specialty && !specialties.includes(specialty)) continue
    let idx = lowerText.indexOf(keyword)
    while (idx !== -1) {
      const start = idx
      const end = idx + keyword.length
      const beforeOk = start === 0 || !/[\p{L}\p{N}]/u.test(lowerText[start - 1])
      const afterOk = end >= lowerText.length || !/[\p{L}\p{N}]/u.test(lowerText[end])
      if (beforeOk && afterOk && !claimed.some(([s, e]) => start < e && end > s)) {
        claimed.push([start, end])
        seenCodes.add(code)
        hits.push({ code, title })
        break
      }
      idx = lowerText.indexOf(keyword, idx + 1)
    }
  }
  return hits
}

// --- candidate term extraction ---------------------------------------------------------
const STOPWORDS = new Set(
  'a an and are as at be been but by do does did for from had has have he her his i if in into is it its me my no not of on or our she that the their them then there these they this to was we were what when where which who will with you your me about have has i\'m i am you\'re it\'s de la le les des un une et patient patients doctor nurse hospital clinic son daughter wife husband mother father child today think feel feeling'.split(
    ' ',
  ),
)

// Build a compact, deduped list of candidate phrases (n-grams 4..1), longest first,
// skipping all-stopword or too-short fragments. Bounded so we never fan out unbounded.
function candidatePhrases(text) {
  const clauses = text.split(/[.,;:!?\n()"']+/)
  const seen = new Set()
  const phrases = []
  for (const clause of clauses) {
    const words = clause
      .trim()
      .split(/\s+/)
      .map((w) => w.replace(/[^\p{L}\p{N}\-']/gu, ''))
      .filter(Boolean)
    for (let n = 4; n >= 1; n--) {
      for (let i = 0; i + n <= words.length; i++) {
        const gram = words.slice(i, i + n)
        // Trim leading/trailing stopwords so "the chest pain" -> "chest pain".
        while (gram.length && STOPWORDS.has(gram[0].toLowerCase())) gram.shift()
        while (gram.length && STOPWORDS.has(gram[gram.length - 1].toLowerCase())) gram.pop()
        if (!gram.length) continue
        const phrase = gram.join(' ')
        const lower = phrase.toLowerCase()
        if (phrase.length < 4 || seen.has(lower)) continue
        if (gram.length === 1 && STOPWORDS.has(lower)) continue
        seen.add(lower)
        phrases.push(phrase)
      }
    }
  }
  return phrases.sort((a, b) => b.length - a.length)
}

// Query a list of candidate phrases against SNOMED (parallel, capped) and resolve span
// overlaps: longest phrase that produced a hit wins (same spirit as MeSH anchor resolution).
async function resolveSnomed(lowerText, candidates) {
  const results = await Promise.all(
    candidates.slice(0, MAX_SNOMED_QUERIES).map(async (phrase) => ({ phrase, concept: await lookupSnomed(phrase) })),
  )
  const claimed = []
  const snomed = []
  const seenConcepts = new Set()
  for (const { phrase, concept } of results) {
    if (!concept) continue
    const start = lowerText.indexOf(phrase.toLowerCase())
    const end = start + phrase.length
    if (start !== -1 && claimed.some(([s, e]) => start < e && end > s)) continue
    if (seenConcepts.has(concept.conceptId)) continue
    if (start !== -1) claimed.push([start, end])
    seenConcepts.add(concept.conceptId)
    snomed.push({ conceptId: concept.conceptId, term: concept.preferredTerm, hierarchyPath: concept.hierarchyPath })
  }
  return snomed
}

// --- public entry point ----------------------------------------------------------------
// Never throws; on any failure returns whatever partial enrichment it gathered.
// `specialty`: a declared clinician specialty. When it maps to a canonical domain rule,
// lookups are FIRST scoped to that specialty (the speed win — out-of-specialty candidate
// terms skip the expensive SNOMED network calls). If the scoped pass finds nothing, we
// retry the full set for that message. "General"/absent/unknown = full lookup as before.
export async function enrichMessage(text, specialty = null) {
  const empty = { snomed: [], icd10: [], domains: [] }
  if (typeof text !== 'string' || !text.trim()) return empty
  try {
    const lowerText = text.toLowerCase()
    const scope = canonicalSpecialty(specialty)

    // ICD-10: local, no network. Scope to the specialty, retry full only if empty.
    let icdLocal = lookupIcdLocal(lowerText, scope)
    if (scope && icdLocal.length === 0) icdLocal = lookupIcdLocal(lowerText)

    // SNOMED: query the top (longest) candidate phrases in parallel, capped. When scoped,
    // enrich only candidates whose text matches the specialty's domain regex (skip the rest
    // — that's the network saving); retry the full candidate set only if that finds nothing.
    const candidates = candidatePhrases(text)
    let snomed
    if (scope) {
      const re = SPECIALTY_RE.get(scope)
      const inScope = candidates.filter((p) => re.test(p))
      // Single network pass only: previously a scoped miss re-queried the FULL candidate
      // set, doubling wall-clock latency in the hot path. Now we fall back to the full set
      // only when the specialty filter left nothing to query (zero network cost so far),
      // so recall is preserved without ever paying for two fan-outs.
      snomed = inScope.length
        ? await resolveSnomed(lowerText, inScope)
        : await resolveSnomed(lowerText, candidates)
    } else {
      snomed = await resolveSnomed(lowerText, candidates)
    }

    // WHO-enrich ICD titles (best-effort, cached, parallel).
    const icd10 = await Promise.all(
      icdLocal.map(async ({ code, title }) => {
        const whoTitle = await whoTitleFor(code)
        return { code, term: whoTitle || title }
      }),
    )

    // Domains: the narrowing signal, derived from SNOMED terms + hierarchy + ICD titles.
    const domainSource = [
      ...snomed.flatMap((s) => [s.term, ...s.hierarchyPath]),
      ...icd10.map((i) => i.term),
    ].join(' ')
    const domains = domainsFor(domainSource)

    return { snomed, icd10, domains }
  } catch (err) {
    console.warn('[terminology] enrichMessage failed:', err.message)
    return empty
  }
}
