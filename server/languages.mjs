// MIRROR of src/lib/languages.ts LANGUAGES. Keep code/name/whisper in sync (edit both).
// `name` is user-visible on the client — it renders in the language pickers, not just tooltips.
export const LANGUAGES = [
  { code: 'en', name: 'English',                        whisper: 'en', formal: '' },
  { code: 'fr', name: 'French',                         whisper: 'fr', formal: 'Address the listener with the formal register (use "vous", not "tu").' },
  { code: 'es', name: 'Spanish',                        whisper: 'es', formal: 'Address the listener with the formal register (use "usted").' },
  { code: 'ar', name: 'Arabic',                         whisper: 'ar', formal: 'Address the listener with a polite, respectful register.' },
  { code: 'zh', name: 'Mandarin Chinese (Simplified)',  whisper: 'zh', formal: 'Address the listener with the polite register (use "您").' },
  { code: 'hi', name: 'Hindi',                          whisper: 'hi', formal: 'Address the listener with the formal register (use "आप").' },
  { code: 'ur', name: 'Urdu',                           whisper: 'ur', formal: 'Address the listener with the formal register (use "آپ").' },
  { code: 'pt', name: 'Portuguese',                     whisper: 'pt', formal: 'Address the listener with the formal register (use "você"/"o senhor"/"a senhora" as appropriate).' },
  { code: 'ru', name: 'Russian',                        whisper: 'ru', formal: 'Address the listener with the formal register (use "вы").' },
  { code: 'de', name: 'German',                         whisper: 'de', formal: 'Address the listener with the formal register (use "Sie").' },
  { code: 'tr', name: 'Turkish',                        whisper: 'tr', formal: 'Address the listener with the formal register (use "siz").' },
]
const BY_CODE = Object.fromEntries(LANGUAGES.map((l) => [l.code, l]))
export const SUPPORTED = new Set(LANGUAGES.map((l) => l.code))
export const LANG_NAME = Object.fromEntries(LANGUAGES.map((l) => [l.code, l.name])) // { en:'English', ... }
export const FORMAL_REGISTER = Object.fromEntries(LANGUAGES.map((l) => [l.code, l.formal])) // '' => omit line
export const whisperCode = (c) => BY_CODE[c]?.whisper ?? c
// TTS voice override map is empty today (Kore is multilingual). fallback provided by caller.
export const TTS_VOICE = {}
export const ttsVoiceFor = (c, fallback) => TTS_VOICE[c] ?? fallback
