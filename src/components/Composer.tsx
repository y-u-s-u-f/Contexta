import { useEffect, useRef } from 'react'
import type { Speaker } from '../lib/types'
import { SPEAKER_META } from '../lib/types'
import { useSpeechInput } from '../lib/speech'

interface Props {
  speaker: Speaker
  onSpeakerChange: (s: Speaker) => void
  draft: string
  onDraftChange: (d: string) => void
  busy: boolean
  onSend: (text: string) => void
}

const PLACEHOLDER: Record<Speaker, string> = {
  clinician: 'Type in English — or tap the mic to speak',
  patient: 'Écrivez en français — ou appuyez sur le micro pour parler',
}

export default function Composer({ speaker, onSpeakerChange, draft, onDraftChange, busy, onSend }: Props) {
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const draftBeforeMicRef = useRef('')

  const { toggle, cancel, listening, transcribing, error, supported } = useSpeechInput((text) => {
    const base = draftBeforeMicRef.current
    onDraftChange(base ? `${base} ${text}` : text)
  })

  useEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`
  }, [draft])

  const submit = () => {
    if (!draft.trim() || busy) return
    // cancel, not stop: a late final recognition result must not repopulate the
    // composer with the text we are sending right now
    cancel()
    onSend(draft)
  }

  const micToggle = () => {
    if (transcribing) return
    // Capture the existing draft only when starting, so dictation appends to it.
    if (!listening) draftBeforeMicRef.current = draft.trim()
    toggle(SPEAKER_META[speaker].lang)
  }

  const canSend = Boolean(draft.trim()) && !busy

  return (
    <footer className="sticky bottom-0 z-20 border-t border-slate-900/5 bg-white/75 backdrop-blur-xl">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-2.5 px-4 pt-3 pb-2.5">
        {/* Who is speaking */}
        <div className="flex rounded-2xl bg-slate-900/5 p-1" role="group" aria-label="Active speaker">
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
                  active ? activeCls : 'text-slate-500 hover:text-slate-700'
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
                  <span className="block text-[13px] font-bold">{SPEAKER_META[s].label}</span>
                  <span className="block text-[10px] opacity-75">{SPEAKER_META[s].sublabel}</span>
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
          <div className="flex min-w-0 flex-1 items-end rounded-2xl bg-white ring-1 ring-slate-900/10 transition focus-within:ring-2 focus-within:ring-teal-600/40">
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
              lang={SPEAKER_META[speaker].lang}
              placeholder={PLACEHOLDER[speaker]}
              className="max-h-[140px] min-w-0 flex-1 resize-none bg-transparent px-4 py-3 text-[15px] leading-snug outline-none placeholder:text-slate-400"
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
                      ? 'bg-slate-100 text-slate-400'
                      : 'bg-slate-100 text-slate-500 hover:bg-slate-200'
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
          <p role="alert" className="pb-0.5 text-center text-[10.5px] font-medium text-rose-600">
            {error}
          </p>
        ) : (
          <p className="pb-0.5 text-center text-[10.5px] text-slate-500">
            Contexta translates — it never diagnoses. Every phrase is verified by an independent back-translation.
          </p>
        )}
      </div>
    </footer>
  )
}
