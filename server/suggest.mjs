import { chat } from './openrouter.mjs'
import { LANG_NAME, FORMAL_REGISTER } from './languages.mjs'

const SUGGEST_MODEL = process.env.CONTEXTA_SUGGEST_MODEL || 'deepseek/deepseek-v4.1-flash'

function parseSuggestions(raw) {
  const cleaned = raw.replace(/```(?:json)?/gi, '').trim()
  // Preferred: extract the first [...] block and JSON.parse it.
  const first = cleaned.indexOf('[')
  const last = cleaned.lastIndexOf(']')
  let items = null
  if (first !== -1 && last > first) {
    try {
      const arr = JSON.parse(cleaned.slice(first, last + 1))
      if (Array.isArray(arr)) items = arr
    } catch {
      /* fall through to line-splitting */
    }
  }
  // Fallback: split into lines, strip bullets/numbering/quotes.
  if (!items) {
    items = cleaned
      .split('\n')
      .map((l) => l.replace(/^[\s\-*\d.)\]"'•]+/, '').replace(/["']\s*,?\s*$/, '').trim())
  }
  return items
    .filter((s) => typeof s === 'string' && s.trim())
    .map((s) => s.trim())
    .slice(0, 3)
}

export async function suggestReplies({ history, forSpeaker, lang, signal }) {
  const roleRule =
    forSpeaker === 'clinician'
      ? `You are drafting what the CLINICIAN might say next: brief, natural follow-up questions or next steps a doctor would ask (about symptoms, history, timing, severity, medication, or the plan). Never diagnose or give medical advice as fact — these are prompts the clinician chooses from.`
      : `You are drafting what the PATIENT might say next: brief, natural replies a patient would give — answering the clinician's question, describing how they feel, or asking a simple clarifying question. Never invent specific clinical facts (no fabricated diagnoses, drug names, or numbers the patient did not state).`

  const registerRule = FORMAL_REGISTER[lang] ? ` ${FORMAL_REGISTER[lang]}` : ''

  const system = `You are a clinical conversation assistant for a live medical interpreting session. Suggest what the ${forSpeaker === 'clinician' ? 'clinician' : 'patient'} could say next.

${roleRule}${registerRule}

Hard rules:
- Write EVERY suggestion in ${LANG_NAME[lang]} and ONLY ${LANG_NAME[lang]}. No other language, no transliteration, no labels.
- Give between 1 and 3 suggestions. Each must be a single short sentence (roughly 12 words or fewer).
- Suggestions must be clinically sensible and safe for a real consultation.
- Output ONLY a JSON array of strings. No code fences, no keys, no commentary. Example: ["…","…","…"]`

  const convo = history.length
    ? `Conversation so far (most recent last):\n${history
        .map((h) => `${h.speaker === 'clinician' ? 'Clinician' : 'Patient'} (${h.lang.toUpperCase()}): ${h.text}`)
        .join('\n')}`
    : `The consultation is just beginning; there is no prior conversation.`

  const user = `${convo}\n\nSuggest 1-3 short ${LANG_NAME[lang]} messages the ${forSpeaker === 'clinician' ? 'clinician' : 'patient'} could say next. Respond with ONLY a JSON array of strings.`

  const raw = await chat({
    model: SUGGEST_MODEL,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ],
    temperature: 0.4,
    maxTokens: 2000,
    signal,
  })
  return parseSuggestions(raw)
}
