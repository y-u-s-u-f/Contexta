import type { Lang } from './languages'

/**
 * Client-side language identification. Pure, synchronous, zero network, zero dependencies.
 *
 * ## Why this exists
 *
 * In ambient mode we have to decide *who spoke* before we translate. The tempting shortcut
 * is to force Whisper into the predicted speaker's language, and it is dangerous: Whisper
 * forced into `en` on French audio does not fail loudly — it emits garbled pseudo-English
 * that flows into the pipeline labelled as English and produces confident nonsense. So the
 * audio goes up unforced, and the transcript that comes back is cross-checked here.
 *
 * That makes the alternation prior (clinician, patient, clinician, …) *self-correcting
 * rather than authoritative*, which is exactly what the doctor-interjects-twice case needs.
 * A high-confidence contradiction re-routes the turn; a low-confidence one only marks it.
 *
 * ## Why it is worth doing locally
 *
 * `transcribe()` reads only `data.text`; OpenAI surfaces a detected `language` only under
 * `response_format: 'verbose_json'`, which OpenRouter may not pass through. This is
 * therefore the *primary* detector, not a fallback — the server field, if it ever arrives,
 * is an upgrade. Being local it also costs no latency, which matters on a path whose whole
 * point is speed.
 *
 * ## How much it can actually decide
 *
 * Script alone resolves 5 of the 11 languages with near-certainty (zh, hi, ru, and the
 * ar/ur pair) and — more to the point — covers the highest-risk pairings, since those are
 * the ones where a misattribution produces gibberish rather than a mildly odd translation.
 * The 6 Latin-script languages fall back to stopword frequency, which is genuinely weaker;
 * `'low'` confidence there is the honest answer and the caller must treat it as such.
 */

export type LangIdResult = { lang: Lang | null; confidence: 'high' | 'low' }

const UNKNOWN: LangIdResult = { lang: null, confidence: 'low' }

// Unicode property escapes, so this stays correct without a codepoint table to maintain.
// Counted per-script rather than first-match: clinical speech is full of loanwords, drug
// names and Western digits, so "contains any Latin letter" is not evidence of anything.
const SCRIPTS = {
  arabic: /\p{Script=Arabic}/gu,
  han: /\p{Script=Han}/gu,
  devanagari: /\p{Script=Devanagari}/gu,
  cyrillic: /\p{Script=Cyrillic}/gu,
  latin: /\p{Script=Latin}/gu,
}

/** Share of counted letters the leading script must hold before we trust it. */
const SCRIPT_DOMINANCE = 0.6
/** Below this many letters in the leading script, even a clean script hit is 'low'. */
const SCRIPT_MIN_LETTERS = 3

// Arabic script is the one genuinely ambiguous case in the set: Arabic and Urdu share it.
// These letters are Urdu (via Persian) and do not occur in ordinary Arabic orthography —
// retroflexes ٹ ڈ ڑ, the nasal ں, bari ye ے, gol/do-chashmi he ہ ھ, farsi ye ی, keheh ک,
// and gaf/che/pe گ چ پ. Any one of them is strong evidence.
const URDU_LETTERS = /[ٹڈڑںےہھیکگچپ]/u
// Conversely: teh marbuta ة and hamza-carrying alefs أ إ آ are ordinary in Arabic and rare
// in Urdu. Weaker than the Urdu signal, so it is only consulted when that one is absent.
const ARABIC_LETTERS = /[ةأإآ]/u

const LATIN_LANGS: Lang[] = ['en', 'fr', 'es', 'pt', 'de', 'tr']

// ~40-55 function words per language. Function words are used because they are the part of
// a sentence that does not change with the topic: a Portuguese sentence about a rash and one
// about chest pain share almost no content words but nearly all of their articles,
// prepositions and clitics. Overlap between neighbours (es/pt especially: `de`, `no`, `por`,
// `para`, `como`) is expected and deliberate — it is handled by requiring a *margin* over
// the runner-up rather than by hunting for perfectly disjoint sets, which do not exist.
const STOPWORDS: Record<string, string[]> = {
  en: ['the','be','to','of','and','a','in','that','have','i','it','for','not','on','with','as','you','do','at','this','but','his','by','from','they','we','say','she','or','an','will','my','one','all','would','there','what','is','are','was','were','been','has','had','can','your','when','how','if','about','out','up','so','me','him','know','take','into','please','okay','yes'],
  fr: ['le','la','les','de','des','du','un','une','et','est','en','que','qui','dans','pour','pas','vous','je','il','elle','ce','cette','sur','avec','ne','au','aux','se','sont','mais','plus','ou','comme','tout','nous','on','son','sa','ses','mon','ma','mes','avez','votre','être','avoir','faire','bien','très','oui','alors','quand','aussi','moi','chez','depuis','peu'],
  es: ['el','la','los','las','de','del','un','una','y','es','en','que','no','se','por','con','para','su','sus','lo','al','como','más','pero','sí','muy','este','esta','esto','ese','cuando','desde','tiene','tengo','está','están','hay','usted','yo','mi','mis','le','me','te','nos','también','porque','sobre','ya','todo','han','ser','hacer','qué','dónde','ahora'],
  pt: ['o','os','as','de','do','da','dos','das','um','uma','e','é','em','no','na','nos','nas','que','não','se','por','com','para','seu','sua','mais','mas','muito','quando','desde','tem','tenho','está','estão','há','você','eu','meu','minha','ao','isso','isto','também','porque','sobre','já','ser','fazer','foi','são','pelo','pela','até','aqui','agora'],
  de: ['der','die','das','den','dem','des','ein','eine','einen','einem','einer','und','ist','nicht','ich','sie','er','es','wir','du','mit','auf','für','von','zu','im','in','an','aus','dass','sich','haben','habe','hat','sind','war','wird','werden','kann','noch','auch','aber','wenn','oder','nur','so','schon','sehr','bitte','danke','mir','mich','ihnen','jetzt','nach','bei','über'],
  tr: ['bir','ve','bu','şu','için','ile','çok','daha','var','yok','ben','sen','biz','siz','ama','gibi','kadar','sonra','önce','her','değil','olarak','olan','oldu','evet','hayır','nasıl','neden','şey','benim','sizin','veya','ki','ya','mı','mi','mu','mü','bana','size','bende','bunu','hangi','kim','nerede','zaman','iyi','tamam','şimdi','ne'],
}

const STOPWORD_SETS: Record<string, Set<string>> = Object.fromEntries(
  Object.entries(STOPWORDS).map(([k, v]) => [k, new Set(v)]),
)

// Orthographic tells: characters that are near-unique to one language *within this set of
// six*. `ç` and `ê` are deliberately absent (shared by fr/pt/tr), as are `ä ö ü` (de and tr).
// Worth a nudge, not a verdict — a two-word sentence may contain none of them.
// NOTE: Turkish uses dotted `İ` and dotless `ı`; the *uppercase* of `ı` is plain ASCII `I`,
// so `I` must never appear in this class — it would fire on every English "I have pain".
const DIACRITICS: Record<string, RegExp> = {
  tr: /[ğışİĞŞ]/u,
  es: /[ñ¿¡]/u,
  pt: /[ãõ]/u,
  de: /ß/u,
  fr: /[œùïû]/u,
}
const DIACRITIC_BONUS = 0.12

/** Below this many tokens, stopword frequency is noise and can never be 'high'. */
const MIN_TOKENS_FOR_HIGH = 3
/** The winner must clear this absolute hit rate... */
const MIN_SCORE_FOR_HIGH = 0.1
/** ...and beat the runner-up by this much. es/pt routinely sit within 0.05 of each other. */
const MIN_MARGIN_FOR_HIGH = 0.08

function countScript(text: string, re: RegExp): number {
  // String.prototype.match resets lastIndex on a global regex before running, so these
  // module-level regexes are safe to share.
  const m = text.match(re)
  return m ? m.length : 0
}

/** Lowercased word tokens. Combining marks are kept attached so `ı`, `ş`, `ã` survive. */
function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{M}'’]+/u)
    .filter((t) => t.length > 0)
}

function pick(lang: Lang, candidates: Lang[], confidence: 'high' | 'low'): LangIdResult {
  // The single invariant of this module: never name a language the caller isn't offering.
  // Returning `de` to a session configured for en/ur would route a turn nowhere.
  return candidates.includes(lang) ? { lang, confidence } : UNKNOWN
}

/** Arabic script: decide between `ar` and `ur`, the only same-script pair in the set. */
function resolveArabicScript(text: string, candidates: Lang[]): LangIdResult {
  const urdu = URDU_LETTERS.test(text)
  const arabic = ARABIC_LETTERS.test(text)
  const hasAr = candidates.includes('ar')
  const hasUr = candidates.includes('ur')

  if (hasAr && hasUr) {
    if (urdu) return { lang: 'ur', confidence: 'high' }
    if (arabic) return { lang: 'ar', confidence: 'high' }
    // Arabic script with no distinguishing letters — short greetings and numerals land
    // here. Default to `ar` (the unmarked case) but say plainly that we are guessing.
    return { lang: 'ar', confidence: 'low' }
  }
  if (hasUr) return { lang: 'ur', confidence: urdu ? 'high' : 'low' }
  // Only `ar` on offer. If the text carries Urdu letters we are fairly sure it *isn't*
  // Arabic, but Urdu isn't a routing option, so hand back the script's best fit as 'low'
  // rather than null — a caller acting on 'low' will fall back to its own prior anyway.
  if (hasAr) return { lang: 'ar', confidence: urdu ? 'low' : arabic ? 'high' : 'low' }
  return UNKNOWN
}

/** Latin script: stopword-frequency scoring across whichever of en/fr/es/pt/de/tr are offered. */
function resolveLatinScript(text: string, candidates: Lang[]): LangIdResult {
  const latin = LATIN_LANGS.filter((l) => candidates.includes(l))
  if (latin.length === 0) return UNKNOWN

  const tokens = tokenize(text)
  const scored = latin
    .map((lang) => {
      const set = STOPWORD_SETS[lang]
      let hits = 0
      for (const t of tokens) if (set.has(t)) hits++
      const base = tokens.length > 0 ? hits / tokens.length : 0
      const hint = DIACRITICS[lang]
      return { lang, score: base + (hint && hint.test(text) ? DIACRITIC_BONUS : 0) }
    })
    .sort((a, b) => b.score - a.score)

  const best = scored[0]

  // Only one Latin language is configured, so Latin script is *itself* the discriminator —
  // the alternative in a two-language session is a different script entirely. Return it
  // regardless of score, and reserve 'high' for when the stopwords agree.
  if (latin.length === 1) {
    const strong = tokens.length >= MIN_TOKENS_FOR_HIGH && best.score >= 0.15
    return { lang: best.lang, confidence: strong ? 'high' : 'low' }
  }

  if (best.score <= 0) return UNKNOWN
  const margin = best.score - scored[1].score
  const strong =
    tokens.length >= MIN_TOKENS_FOR_HIGH &&
    best.score >= MIN_SCORE_FOR_HIGH &&
    margin >= MIN_MARGIN_FOR_HIGH
  return { lang: best.lang, confidence: strong ? 'high' : 'low' }
}

/**
 * Identify the language of `text`, restricted to `candidates` (normally the session's two
 * configured languages).
 *
 * Returns `{ lang: null, confidence: 'low' }` whenever nothing is decidable — an empty or
 * very short transcript, a script nobody in `candidates` uses, digits only. Callers must
 * treat `'low'` as "keep your prior"; only `'high'` is strong enough to override an
 * alternation-based attribution.
 */
export function identifyLang(text: string, candidates: Lang[]): LangIdResult {
  if (!text || !text.trim() || candidates.length === 0) return UNKNOWN

  const counts = {
    arabic: countScript(text, SCRIPTS.arabic),
    han: countScript(text, SCRIPTS.han),
    devanagari: countScript(text, SCRIPTS.devanagari),
    cyrillic: countScript(text, SCRIPTS.cyrillic),
    latin: countScript(text, SCRIPTS.latin),
  }
  const total = counts.arabic + counts.han + counts.devanagari + counts.cyrillic + counts.latin
  if (total === 0) return UNKNOWN // digits, punctuation, emoji — no letters to judge

  const entries = Object.entries(counts) as [keyof typeof counts, number][]
  entries.sort((a, b) => b[1] - a[1])
  const [script, letters] = entries[0]

  // A dominance test rather than a plain max: an Arabic sentence quoting an English drug
  // name is still Arabic, but a sentence that is genuinely half-and-half is not evidence
  // for either and should fall through to 'low' rather than pick the marginal winner.
  if (letters / total < SCRIPT_DOMINANCE) return UNKNOWN

  if (script === 'latin') return resolveLatinScript(text, candidates)
  if (script === 'arabic') return resolveArabicScript(text, candidates)

  // The unambiguous scripts. `hi` is the only Devanagari language we offer and `ur` is the
  // only reason it needs saying: Hindi and Urdu are close to the same spoken language and
  // are told apart *only* by script, which is precisely why this check is reliable.
  const byScript: Record<string, Lang> = { han: 'zh', devanagari: 'hi', cyrillic: 'ru' }
  const lang = byScript[script]
  if (!lang) return UNKNOWN
  return pick(lang, candidates, letters >= SCRIPT_MIN_LETTERS ? 'high' : 'low')
}
