export type Lang = 'en' | 'fr' | 'es' | 'ar' | 'zh' | 'hi' | 'ur' | 'pt' | 'ru' | 'de' | 'tr'

export interface LangConfig {
  code: Lang
  name: string     // English name — MUST equal server LANGUAGES[].name
  native: string   // native display label for UI
  rtl: boolean
  whisper: string  // ISO-639-1 passed to Whisper STT
  ttsVoice?: string // optional per-language Gemini voice override
}

// SINGLE SOURCE OF TRUTH (client). Adding a 12th language = one row here (+ optional glossary).
// MIRROR: server/languages.mjs — keep code/name/whisper in sync.
export const LANGUAGES: LangConfig[] = [
  { code: 'en', name: 'English',                        native: 'English',   rtl: false, whisper: 'en' },
  { code: 'fr', name: 'French',                         native: 'Français',  rtl: false, whisper: 'fr' },
  { code: 'es', name: 'Spanish',                        native: 'Español',   rtl: false, whisper: 'es' },
  { code: 'ar', name: 'Arabic',                         native: 'العربية',   rtl: true,  whisper: 'ar' },
  { code: 'zh', name: 'Mandarin Chinese (Simplified)',  native: '中文',       rtl: false, whisper: 'zh' },
  { code: 'hi', name: 'Hindi',                          native: 'हिन्दी',    rtl: false, whisper: 'hi' },
  { code: 'ur', name: 'Urdu',                           native: 'اردو',      rtl: true,  whisper: 'ur' },
  { code: 'pt', name: 'Portuguese',                     native: 'Português', rtl: false, whisper: 'pt' },
  { code: 'ru', name: 'Russian',                        native: 'Русский',   rtl: false, whisper: 'ru' },
  { code: 'de', name: 'German',                         native: 'Deutsch',   rtl: false, whisper: 'de' },
  { code: 'tr', name: 'Turkish',                        native: 'Türkçe',    rtl: false, whisper: 'tr' },
]

export const LANG_CODES: Lang[] = LANGUAGES.map((l) => l.code)
const BY_CODE = Object.fromEntries(LANGUAGES.map((l) => [l.code, l])) as Record<Lang, LangConfig>
export const langConfig = (c: Lang): LangConfig => BY_CODE[c]
export const langNative = (c: Lang): string => BY_CODE[c].native
export const langName   = (c: Lang): string => BY_CODE[c].name
export const isRtl      = (c: Lang): boolean => BY_CODE[c].rtl
export const dirOf      = (c: Lang): 'rtl' | 'ltr' => (BY_CODE[c].rtl ? 'rtl' : 'ltr')
