import { useEffect, useRef } from 'react'
import type { Lang, Speaker } from '../lib/types'
import { LANGUAGES, langNative, langOptionLabel, dirOf } from '../lib/languages'
import { useSpeechInput, unlockAudio } from '../lib/speech'
import type { TranscriptAudio } from '../lib/speech'

interface Props {
  speaker: Speaker
  onSpeakerChange: (s: Speaker) => void
  // Language selectors are anchored to roles, not to translation direction: the clinician's
  // language is always the left dropdown, the patient's always the right.
  clinicianLang: Lang
  patientLang: Lang
  onClinicianLangChange: (l: Lang) => void
  onPatientLangChange: (l: Lang) => void
  onSwap: () => void
  draft: string
  onDraftChange: (d: string) => void
  /**
   * Monotonic counter. Every increment moves the caret to the end of the composer and
   * focuses it — how "Rephrase & try again" hands the sentence back to the clinician ready
   * to edit. A counter rather than a boolean so two consecutive rephrases both land.
   */
  focusSignal?: number
  busy: boolean
  onSend: (text: string, audio?: TranscriptAudio) => void
}

export default function Composer({
  speaker,
  onSpeakerChange,
  clinicianLang,
  patientLang,
  onClinicianLangChange,
  onPatientLangChange,
  onSwap,
  draft,
  onDraftChange,
  focusSignal,
  busy,
  onSend,
}: Props) {
  // Source language for the active speaker — derived from the role-anchored langs. Drives
  // dictation language, the textarea's lang/dir, and the placeholder.
  const sourceLang = speaker === 'clinician' ? clinicianLang : patientLang
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const draftBeforeMicRef = useRef('')
  const prevSourceLangRef = useRef(sourceLang)
  // Holds the source clip for the current unsent draft. Ownership transfers to the
  // Exchange on send (cleared without revoke); a re-dictation into the same draft
  // supersedes the prior unsent clip, whose URL we revoke to avoid a leak.
  const micAudioRef = useRef<TranscriptAudio | null>(null)

  const { toggle, cancel, listening, transcribing, error, supported } = useSpeechInput((text, audio) => {
    const base = draftBeforeMicRef.current
    onDraftChange(base ? `${base} ${text}` : text)
    if (audio) {
      if (micAudioRef.current) URL.revokeObjectURL(micAudioRef.current.audioUrl)
      micAudioRef.current = audio
    }
  })

  useEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`
  }, [draft])

  // Take the caret on request. Skipped on the initial render (`focusSignal` starts at 0) so
  // opening the app doesn't pop a keyboard on a tablet nobody has tapped yet.
  useEffect(() => {
    if (!focusSignal) return
    const el = textareaRef.current
    if (!el) return
    el.focus()
    el.setSelectionRange(el.value.length, el.value.length)
  }, [focusSignal])

  // Dictation freezes its language at record-start. If the source language flips
  // mid-recording (speaker toggle or source select), the in-flight clip would be
  // transcribed under the old language and then sent under the new one — a mislabeled
  // exchange. On an actual source-language change, cancel the recording so the user
  // re-dictates under the language they actually selected. Guarded by a prev-value ref
  // so merely starting to record (which flips `listening`, not `sourceLang`) doesn't
  // cancel the fresh clip.
  useEffect(() => {
    if (prevSourceLangRef.current !== sourceLang) {
      prevSourceLangRef.current = sourceLang
      if (listening) cancel()
    }
  }, [sourceLang, listening, cancel])

  const submit = () => {
    if (!draft.trim() || busy) return
    // cancel, not stop: a late final recognition result must not repopulate the
    // composer with the text we are sending right now
    cancel()
    // Hand any dictated clip to the Exchange (App revokes it on session reset).
    const audio = micAudioRef.current ?? undefined
    micAudioRef.current = null
    onSend(draft, audio)
  }

  const micToggle = () => {
    if (transcribing) return
    // Cheap, idempotent, and this is a guaranteed user gesture. Safari grants playback
    // activation only to an element touched during a real gesture, so spending every
    // gesture we get means later auto-playback isn't blocked — including a clinician who
    // dictates first and only turns on ambient mode afterwards.
    unlockAudio()
    // Capture the existing draft only when starting, so dictation appends to it.
    if (!listening) draftBeforeMicRef.current = draft.trim()
    toggle(sourceLang)
  }

  const canSend = Boolean(draft.trim()) && !busy

  return (
    <footer className="sticky bottom-0 z-20 border-t border-slate-900/5 bg-white/75 backdrop-blur-xl dark:border-white/10 dark:bg-slate-900/75">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-2.5 px-4 pt-3 pb-2.5">
        {/* Language pair — anchored to roles: clinician left, patient right */}
        <div className="flex items-end gap-2" role="group" aria-label="Language pair">
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="px-1 text-[10px] font-bold tracking-wide text-teal-700 uppercase dark:text-teal-400">
              Clinician speaks
            </span>
            <select
              value={clinicianLang}
              onChange={(e) => onClinicianLangChange(e.target.value as Lang)}
              aria-label="Clinician language"
              dir="ltr"
              className="min-w-0 rounded-xl bg-white px-3 py-2 text-[13px] font-semibold text-ink ring-1 ring-slate-900/10 outline-none transition hover:ring-slate-900/20 focus:ring-2 focus:ring-teal-600/50 dark:bg-slate-800 dark:ring-white/10 dark:hover:ring-white/20"
            >
              {LANGUAGES.map((l) => (
                <option key={l.code} value={l.code} lang={l.code} disabled={l.code === patientLang}>
                  {langOptionLabel(l.code)}
                </option>
              ))}
            </select>
          </div>
          <button
            type="button"
            onClick={onSwap}
            title="Swap the two roles' languages"
            aria-label="Swap the two roles' languages"
            className="mb-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white text-slate-600 ring-1 ring-slate-900/10 transition hover:text-ink hover:ring-slate-900/20 dark:bg-slate-800 dark:text-slate-300 dark:ring-white/10 dark:hover:ring-white/20"
          >
            <svg viewBox="0 0 24 24" className="h-4.5 w-4.5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M7 4 3 8l4 4" />
              <path d="M3 8h14" />
              <path d="m17 20 4-4-4-4" />
              <path d="M21 16H7" />
            </svg>
          </button>
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="px-1 text-right text-[10px] font-bold tracking-wide text-indigo-600 uppercase dark:text-indigo-400">
              Patient speaks
            </span>
            <select
              value={patientLang}
              onChange={(e) => onPatientLangChange(e.target.value as Lang)}
              aria-label="Patient language"
              dir="ltr"
              className="min-w-0 rounded-xl bg-white px-3 py-2 text-[13px] font-semibold text-ink ring-1 ring-slate-900/10 outline-none transition hover:ring-slate-900/20 focus:ring-2 focus:ring-indigo-600/50 dark:bg-slate-800 dark:ring-white/10 dark:hover:ring-white/20"
            >
              {LANGUAGES.map((l) => (
                <option key={l.code} value={l.code} lang={l.code} disabled={l.code === clinicianLang}>
                  {langOptionLabel(l.code)}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Who is speaking */}
        <div className="flex rounded-2xl bg-slate-900/5 p-1 dark:bg-white/10" role="group" aria-label="Active speaker">
          {(['clinician', 'patient'] as Speaker[]).map((s) => {
            const active = speaker === s
            const activeCls = s === 'clinician' ? 'bg-teal-700 text-white shadow-md shadow-teal-700/25' : 'bg-indigo-600 text-white shadow-md shadow-indigo-600/25'
            return (
              <button
                key={s}
                type="button"
                onClick={() => onSpeakerChange(s)}
                aria-pressed={active}
                className={`flex flex-1 items-center justify-center gap-2 rounded-xl px-3 py-2 transition ${
                  active ? activeCls : 'text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                {s === 'clinician' ? (
                  <svg viewBox="0 0 24 24" className="h-4.5 w-4.5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                    <path d="M4.5 3.5v5a5 5 0 0 0 10 0v-5" />
                    <path d="M9.5 13.5v2a5 5 0 0 0 10 0v-1" />
                    <circle cx="19.5" cy="11.5" r="2.5" />
                  </svg>
                ) : (
                  <svg viewBox="0 0 24 24" className="h-4.5 w-4.5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                    <circle cx="12" cy="7" r="4" />
                    <path d="M20 21a8 8 0 0 0-16 0" />
                  </svg>
                )}
                <span className="text-left leading-tight">
                  <span className="block text-[13px] font-bold">{s === 'clinician' ? 'Clinician' : 'Patient'}</span>
                  <span className="block text-[10px] opacity-75">
                    {langNative(s === 'clinician' ? clinicianLang : patientLang)}
                  </span>
                </span>
              </button>
            )
          })}
        </div>

        {/* Input row */}
        <form
          className="flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            submit()
          }}
        >
          <div className="flex min-w-0 flex-1 items-end rounded-2xl bg-white ring-1 ring-slate-900/10 transition focus-within:ring-2 focus-within:ring-teal-600/40 dark:bg-slate-800 dark:ring-white/10">
            <textarea
              ref={textareaRef}
              value={draft}
              onChange={(e) => onDraftChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  submit()
                }
              }}
              rows={1}
              lang={sourceLang}
              dir={dirOf(sourceLang)}
              placeholder={`Type in ${langNative(sourceLang)} — or tap the mic to speak`}
              className="max-h-[140px] min-w-0 flex-1 resize-none bg-transparent px-4 py-3 text-[15px] leading-snug outline-none placeholder:text-slate-400 dark:placeholder:text-slate-500"
            />
            {supported && (
              <button
                type="button"
                title={transcribing ? 'Transcribing…' : listening ? 'Tap to stop' : 'Tap to dictate'}
                aria-label={listening ? 'Stop dictation' : 'Dictate (tap to speak)'}
                aria-pressed={listening}
                aria-busy={transcribing}
                disabled={transcribing}
                onClick={micToggle}
                className={`m-1.5 flex h-9 w-9 shrink-0 touch-none items-center justify-center rounded-full transition select-none disabled:cursor-not-allowed ${
                  listening
                    ? 'mic-live bg-rose-600 text-white'
                    : transcribing
                      ? 'bg-slate-100 text-slate-400 dark:bg-slate-700 dark:text-slate-500'
                      : 'bg-slate-100 text-slate-500 hover:bg-slate-200 dark:bg-slate-700 dark:text-slate-300 dark:hover:bg-slate-600'
                }`}
              >
                {transcribing ? (
                  <svg viewBox="0 0 24 24" className="h-4.5 w-4.5 animate-spin" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" aria-hidden>
                    <path d="M21 12a9 9 0 1 1-6.2-8.56" />
                  </svg>
                ) : (
                  <svg viewBox="0 0 24 24" className="h-4.5 w-4.5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                    <rect x="9" y="2" width="6" height="12" rx="3" />
                    <path d="M5 10a7 7 0 0 0 14 0M12 19v3" />
                  </svg>
                )}
              </button>
            )}
          </div>
          <button
            type="submit"
            disabled={!canSend}
            title="Send for verified translation"
            aria-label="Send for verified translation"
            className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl text-white shadow-md transition disabled:cursor-not-allowed disabled:opacity-35 ${
              speaker === 'clinician'
                ? 'bg-teal-700 shadow-teal-700/30 hover:bg-teal-800'
                : 'bg-indigo-600 shadow-indigo-600/30 hover:bg-indigo-700'
            }`}
          >
            {busy ? (
              <svg viewBox="0 0 24 24" className="h-5 w-5 animate-spin" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" aria-hidden>
                <path d="M21 12a9 9 0 1 1-6.2-8.56" />
              </svg>
            ) : (
              <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d="m22 2-7 20-4-9-9-4Z" />
                <path d="M22 2 11 13" />
              </svg>
            )}
          </button>
        </form>

        {error ? (
          <p role="alert" className="pb-0.5 text-center text-[10.5px] font-medium text-rose-600 dark:text-rose-400">
            {error}
          </p>
        ) : (
          <p className="pb-0.5 text-center text-[10.5px] text-slate-500 dark:text-slate-400">
            Contexta translates — it never diagnoses. Every phrase is cross-checked by an independent back-translation.
          </p>
        )}
      </div>
    </footer>
  )
}
