/**
 * Whisper silence-hallucination filter, shared by both capture paths.
 *
 * Whisper does not report "I heard nothing". Handed room tone, a chair scrape or the tail of
 * our own TTS, it emits a confident, well-formed sentence — overwhelmingly one of a small set
 * of phrases learnt from the subtitle corpora it was trained on ("Thank you.", "Thanks for
 * watching!", "谢谢观看", "Sous-titres réalisés par…"). In a consultation those arrive as a turn
 * nobody took, get translated, and are read aloud to the patient.
 *
 * `hasLetters` in `ambient.ts` catches only the punctuation/glyph/empty subset. This catches
 * the rest.
 *
 * ── The safety property ─────────────────────────────────────────────────────────────────
 * Every blocklist test matches the WHOLE normalized transcript, never a substring. "Thank
 * you for coming in today, Mr. Chen" is a different string from "thank you" and is never at
 * risk; a bare "Thank you." is dropped. That is the accepted trade — a courtesy lost is
 * recoverable in the room, a fabricated clinical turn read aloud to a patient is not.
 *
 * Consent tokens ("yes", "no", and their translations) appear in no tier at any threshold.
 *
 * Nothing here is language-specific to the session: Whisper emits Korean, Japanese and Russian
 * subtitle credits on English-only audio, so every family is checked on every transcript.
 */

export interface GhostSignals {
  /** Voiced audio in the segment, from the VAD. Absent on the tap-to-talk path. */
  voicedMs?: number
  /** Total clip length including pre-roll and tail. */
  durationMs?: number
  /** Why the segment ended: 'silence' | 'maxlen' | 'gate'. */
  reason?: string
}

/**
 * Fold a transcript to a comparison key: NFKC, lowercase, diacritics stripped, and every
 * punctuation mark, symbol and space removed. "Thank you.", "thank-you!" and "Thank you"
 * all collapse to `thankyou`, so the blocklist needs one entry per phrase rather than one
 * per way of writing it.
 */
function normalize(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .replace(/[\p{P}\p{S}\p{Z}\s]+/gu, '')
}

/**
 * Whisper's silence vocabulary, in three tiers by how much it would cost to be wrong.
 * Every entry is matched against the WHOLE normalized transcript, never as a substring —
 * "thank you" as a blocklist hit and "Thank you for coming in today" are different strings,
 * so a real sentence containing a courtesy is never at risk.
 *
 * Stored pre-normalized (see `normalize`), which is why the entries carry no punctuation.
 */

/**
 * Tier 1 — video-platform boilerplate. Nobody says these in a consultation room in any
 * language, so they are dropped unconditionally. Whisper emits the Japanese, Korean and
 * Russian entries on English-only audio, which is why every family is always checked.
 */
const GHOST_ALWAYS = new Set(
  [
    'thanks for watching', 'thank you for watching', 'thanks for watching everyone',
    'please subscribe', 'like and subscribe', 'dont forget to subscribe',
    'see you in the next video', 'see you next time',
    'merci de votre attention', 'merci davoir regarde cette video', 'abonnez vous',
    'gracias por ver el video', 'suscribete al canal',
    'obrigado por assistir', 'inscreva se no canal',
    'danke furs zuschauen', 'abonniert den kanal',
    'grazie per aver guardato', 'iscriviti al canale',
    'izlediginiz icin tesekkurler', 'abone olmayi unutmayin',
    'спасибо за просмотр', 'подписывайтесь на канал', 'продолжение следует',
    'شكرا على المشاهدة', 'اشترك في القناة',
    'देखने के लिए धन्यवाद',
    '谢谢观看', '感谢观看', '谢谢大家的观看', '请订阅', '请点赞订阅', '请不吝点赞订阅转发打赏支持明镜与点点栏目',
    'ご視聴ありがとうございました', 'ご視聴ありがとうございます', 'チャンネル登録お願いします',
    '시청해주셔서 감사합니다', '구독과 좋아요 부탁드립니다',
  ].map(normalize),
)

/**
 * Tier 2 — bare courtesies. A clinician really can end a visit with "Thank you.", so
 * dropping these loses a real turn now and then. That is the accepted trade: an unspoken
 * courtesy is recoverable in the room, a fabricated turn read aloud to a patient is not.
 * Anything longer than the bare phrase (a courtesy inside a sentence) is untouched.
 */
const GHOST_COURTESY = new Set(
  [
    'thank you', 'thanks', 'thank you very much', 'thanks a lot',
    'bye', 'bye bye', 'goodbye', 'good night',
    'merci', 'merci beaucoup', 'au revoir', 'a bientot', 'bonne journee',
    'gracias', 'muchas gracias', 'adios', 'hasta luego',
    'obrigado', 'obrigada', 'ate logo',
    'danke', 'danke schon', 'vielen dank', 'tschuss', 'auf wiedersehen',
    'grazie', 'grazie mille', 'ciao', 'arrivederci',
    'tesekkurler', 'tesekkur ederim', 'gorusuruz', 'hosca kal',
    'спасибо', 'спасибо большое', 'до свидания', 'пока',
    'شكرا', 'شكرا لكم', 'شكرا جزيلا', 'الى اللقاء', 'مع السلامة',
    'धन्यवाद', 'शुक्रिया', 'अलविदा', 'شکریہ', 'خدا حافظ',
    '谢谢', '谢谢你', '再见', '拜拜', '晚安',
    'ありがとうございました', 'ありがとうございます', 'さようなら', 'おやすみなさい',
    '감사합니다', '고맙습니다', '안녕히 계세요',
  ].map(normalize),
)

/**
 * Tier 3 — single filler tokens Whisper emits on pure noise ("You.", "So.", "Mm."). These
 * are also plausible human backchannel, so they are dropped ONLY when the VAD reports the
 * clip was mostly silence. Without that evidence they pass through.
 *
 * Deliberately absent: "yes", "no", "oui", "non" and every other consent token. A dropped
 * "No." is a clinical event, and no amount of hallucination is worth risking it.
 */
const GHOST_FILLER = new Set(
  [
    'you', 'so', 'the', 'a', 'oh', 'ah', 'um', 'uh', 'hmm', 'mm', 'mhm', 'hm',
    'okay', 'ok', 'right', 'well',
    'euh', 'ben', 'bon', 'eh', 'este', 'pues', 'also', 'naja', 'ну', 'вот',
    '嗯', '啊', '哦', 'えー', 'あの', '그', '음',
  ].map(normalize),
)

/**
 * Subtitle-corpus credits, as patterns rather than exact phrases: the name of the fictional
 * translator varies but the frame around it does not. Matched as substrings, since a credit
 * line often arrives with a fragment of real audio attached to it.
 */
const GHOST_PATTERNS: RegExp[] = [
  /amara\.?org/i,
  /subtitle[sd]?\s*(by|:)/i,
  /sous[-\s]?titres?\s*(realises?|par|:)/i,
  /subtitulos?\s*(por|realizados|:)/i,
  /legendas?\s*(por|:)/i,
  /untertitel\s*(von|:)/i,
  /transcri(pt|ption|bed)\s*(by|:)/i,
  /captions?\s*by/i,
  /字幕|翻譯|翻译提供|字幕組/,
  /субтитр/i,
  /자막/,
]

/** Word-ish tokens, for the repetition test on space-separated scripts. */
const words = (text: string): string[] => text.trim().split(/\s+/).filter(Boolean)

/** Scripts with no word boundaries, where the repetition test has to run over characters. */
const isDenseScript = (text: string): boolean =>
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}]/u.test(text)

/**
 * Whisper's decode loop: the model latches onto a phrase and emits it until the token budget
 * runs out ("okay. okay. okay. okay."). Real speech repeats a word twice for emphasis, never
 * four times identically, so this fires at any length and needs no blocklist entry.
 */
function isRepetitionLoop(text: string): boolean {
  // Consecutive runs of a 1-3 unit sequence, over words for spaced scripts and over bare
  // characters for dense ones (which have no word boundaries to split on).
  const dense = isDenseScript(text)
  const units = dense ? [...normalize(text)] : words(text.toLowerCase())
  const minRuns = dense ? 5 : 4
  for (let size = 1; size <= 3; size++) {
    for (let start = 0; start + size * minRuns <= units.length; start++) {
      const unit = units.slice(start, start + size).join(' ')
      let runs = 1
      let at = start + size
      while (at + size <= units.length && units.slice(at, at + size).join(' ') === unit) {
        runs++
        at += size
      }
      if (runs >= minRuns) return true
    }
  }
  return false
}

/**
 * A clip is "mostly silence" when the VAD says so — under a second of voiced audio, or a
 * clip whose voiced fraction is small enough that most of what Whisper decoded was room
 * tone. Only meaningful on the ambient path; tap-to-talk has no VAD and passes no signals,
 * where its own pre-upload energy gate does this job instead.
 */
function mostlySilence({ voicedMs, durationMs }: GhostSignals): boolean {
  if (voicedMs === undefined) return false
  if (voicedMs < 700) return true
  return durationMs !== undefined && durationMs > 0 && voicedMs / durationMs < 0.35
}

/**
 * True when this transcript is Whisper talking to itself rather than a person talking to the
 * room. Callers drop the utterance silently — a ghost is not an error, and a toast for every
 * passing HVAC cycle would be worse than the bug it reports.
 */
export function isGhostTranscript(text: string, signals: GhostSignals = {}): boolean {
  const trimmed = text.trim()
  if (!trimmed) return true

  // Boilerplate and decode loops: never clinical speech, so no length or signal condition.
  if (GHOST_PATTERNS.some((re) => re.test(trimmed))) return true
  if (isRepetitionLoop(trimmed)) return true

  const key = normalize(trimmed)
  if (!key) return true // punctuation, music glyphs, whitespace — nothing was said
  if (GHOST_ALWAYS.has(key)) return true
  if (GHOST_COURTESY.has(key)) return true

  // Filler tokens are real backchannel until the VAD says the clip was mostly silence.
  return GHOST_FILLER.has(key) && mostlySilence(signals)
}

/** One place to log a drop, so a room can be tuned from the console. */
export function logGhost(source: string, text: string, signals: GhostSignals = {}): void {
  console.debug('[ghost] dropped', { source, text, ...signals })
}
