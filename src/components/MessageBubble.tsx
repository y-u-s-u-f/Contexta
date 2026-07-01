import { useState } from 'react'
import type { Exchange } from '../lib/types'
import AccuracyBadge from './AccuracyBadge'
import ConfirmationCard from './ConfirmationCard'

interface Props {
  exchange: Exchange
  playing: boolean
  onConfirm: () => void
  onDiscard: () => void
  onRetry: () => void
  onPlayToggle: () => void
}

const STAGE_LABEL: Record<string, string> = {
  translating: 'Translating…',
  backtranslating: 'Back-translating to verify…',
  verifying: 'Scoring meaning survival…',
}

export default function MessageBubble({ exchange: ex, playing, onConfirm, onDiscard, onRetry, onPlayToggle }: Props) {
  const [showDetails, setShowDetails] = useState(false)
  const isClinician = ex.speaker === 'clinician'
  const pending = ex.status === 'translating' || ex.status === 'backtranslating' || ex.status === 'verifying'
  const settled = ex.status === 'auto' || ex.status === 'confirmed'
  const rejected = ex.status === 'rejected'
  const gated = ex.status === 'needs_confirmation'
  // Text the verification chain never cleared stays hidden: gated, errored (verification
  // never completed), and discarded translations must not be readable by the patient.
  const hidden = gated || rejected || ex.status === 'error'
  const time = new Date(ex.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

  const accentText = isClinician ? 'text-teal-700' : 'text-indigo-600'
  const accentBg = isClinician ? 'bg-teal-700' : 'bg-indigo-600'

  return (
    <div className={`msg-enter flex ${isClinician ? 'justify-start' : 'justify-end'}`}>
      <div
        className={`w-full max-w-[600px] rounded-2xl bg-white px-4 py-3.5 ring-1 ring-slate-900/5 shadow-[0_1px_2px_rgba(2,32,41,0.05),0_10px_28px_-14px_rgba(2,32,41,0.18)] sm:w-[85%] ${
          isClinician ? 'rounded-tl-md' : 'rounded-tr-md'
        } ${rejected ? 'opacity-55' : ''}`}
      >
        {/* Speaker + time */}
        <div className="mb-1.5 flex items-center gap-1.5">
          <span className={`h-2 w-2 rounded-full ${accentBg}`} />
          <span className={`text-[10.5px] font-bold tracking-wider uppercase ${accentText}`}>
            {isClinician ? 'Clinician · English' : 'Patient · Français'}
          </span>
          <span className="ml-auto text-[10.5px] text-slate-500">{time}</span>
        </div>

        {/* Original (what this person said) */}
        <p className="text-[13px] leading-relaxed text-slate-500">{ex.original}</p>

        <div className="my-2.5 flex items-center gap-2">
          <span className="h-px flex-1 bg-slate-100" />
          <svg viewBox="0 0 24 24" className="h-3 w-3 text-slate-300" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M12 5v14m0 0-5-5m5 5 5-5" />
          </svg>
          <span className="h-px flex-1 bg-slate-100" />
        </div>

        {/* Translation (what the other person reads) */}
        <div className="relative">
          <p
            className={`text-[16.5px] leading-relaxed font-[450] text-ink ${
              ex.status === 'translating' && ex.translation ? 'streaming-caret' : ''
            } ${hidden ? 'blur-[7px] select-none' : ''} ${rejected ? 'line-through decoration-rose-300' : ''}`}
            lang={ex.targetLang}
            aria-hidden={hidden}
          >
            {ex.translation || (ex.status === 'translating' ? ' ' : '')}
          </p>
          {gated && (
            <div className="absolute inset-0 flex items-center justify-center">
              <span className="flex items-center gap-1.5 rounded-full bg-white/95 px-3 py-1.5 text-[11.5px] font-semibold text-amber-700 ring-1 ring-amber-200 shadow-sm">
                <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <rect x="5" y="11" width="14" height="10" rx="2" />
                  <path d="M8 11V7a4 4 0 0 1 8 0v4" />
                </svg>
                {ex.targetLang === 'fr' ? 'En attente de validation par le médecin' : 'Awaiting clinician review'}
              </span>
            </div>
          )}
        </div>

        {/* MeSH anchor chips */}
        {ex.anchors.length > 0 && !rejected && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {ex.anchors.map((a, i) => (
              <span
                key={i}
                className="inline-flex items-center gap-1 rounded-full bg-teal-50 px-2 py-0.5 text-[10.5px] font-medium text-teal-800 ring-1 ring-teal-600/15"
                title="Verified clinical term — Le MeSH bilingue (Inserm/NLM)"
              >
                <svg viewBox="0 0 24 24" className="h-3 w-3 text-teal-600" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path d="M12 2 4 5v6c0 5 3.4 9.4 8 11 4.6-1.6 8-6 8-11V5l-8-3Z" />
                  <path d="m9 12 2 2 4-4" />
                </svg>
                {a.source} → {a.target}
              </span>
            ))}
          </div>
        )}

        {/* Status footer */}
        {pending && (
          <div role="status" aria-live="polite" className="mt-2.5 flex items-center gap-2 text-[11.5px] font-medium text-slate-500">
            <span className="flex gap-0.5">
              <span className="thinking-dot h-1 w-1 rounded-full bg-slate-400" />
              <span className="thinking-dot h-1 w-1 rounded-full bg-slate-400" />
              <span className="thinking-dot h-1 w-1 rounded-full bg-slate-400" />
            </span>
            {STAGE_LABEL[ex.status]}
          </div>
        )}

        {settled && (
          <div role="status" aria-live="polite" className="mt-2.5 flex items-center gap-2.5">
            <AccuracyBadge score={ex.score} size={34} />
            <div className="leading-tight">
              {ex.status === 'auto' ? (
                <>
                  <p className="text-[11.5px] font-bold text-emerald-700">Meaning verified</p>
                  <p className="text-[10px] text-slate-500">independent back-translation check</p>
                </>
              ) : (
                <>
                  <p className="text-[11.5px] font-bold text-amber-700">Clinician-confirmed</p>
                  <p className="text-[10px] text-slate-500">reviewed and approved manually</p>
                </>
              )}
            </div>
            <div className="ml-auto flex items-center gap-1">
              <button
                type="button"
                onClick={onPlayToggle}
                title={playing ? 'Stop playback' : `Play aloud (${ex.targetLang === 'fr' ? 'français' : 'English'})`}
                aria-label={playing ? 'Stop playback' : 'Play translation aloud'}
                className={`flex h-8 w-8 items-center justify-center rounded-full transition ${
                  playing ? `${isClinician ? 'bg-teal-700' : 'bg-indigo-600'} text-white` : 'text-slate-400 hover:bg-slate-900/5 hover:text-slate-600'
                }`}
              >
                {playing ? (
                  <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="currentColor" aria-hidden>
                    <rect x="6" y="6" width="12" height="12" rx="2" />
                  </svg>
                ) : (
                  <svg viewBox="0 0 24 24" className="h-4.5 w-4.5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                    <path d="M11 5 6 9H3v6h3l5 4V5Z" />
                    <path d="M15.5 8.5a5 5 0 0 1 0 7M18.4 5.6a9 9 0 0 1 0 12.8" />
                  </svg>
                )}
              </button>
              <button
                type="button"
                onClick={() => setShowDetails((v) => !v)}
                title="Verification details"
                aria-label="Verification details"
                aria-expanded={showDetails}
                className="flex h-8 w-8 items-center justify-center rounded-full text-slate-400 transition hover:bg-slate-900/5 hover:text-slate-600"
              >
                <svg
                  viewBox="0 0 24 24"
                  className={`h-4 w-4 transition-transform ${showDetails ? 'rotate-180' : ''}`}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden
                >
                  <path d="m6 9 6 6 6-6" />
                </svg>
              </button>
            </div>
          </div>
        )}

        {settled && showDetails && (
          <div className="mt-2 space-y-2 rounded-xl bg-slate-50 px-3 py-2.5 text-[12px] leading-relaxed">
            <div>
              <p className="text-[9.5px] font-bold tracking-widest text-slate-500 uppercase">
                Heard back as ({ex.sourceLang.toUpperCase()}, blind back-translation)
              </p>
              <p className="text-slate-600">{ex.backTranslation || '—'}</p>
            </div>
            {ex.summary && (
              <div>
                <p className="text-[9.5px] font-bold tracking-widest text-slate-500 uppercase">Verifier's note</p>
                <p className="text-slate-600">{ex.summary}</p>
              </div>
            )}
          </div>
        )}

        {rejected && (
          <p className="mt-2 text-[11.5px] font-semibold text-rose-500">
            {ex.targetLang === 'fr'
              ? 'Discarded — the clinician is rephrasing. / Traduction écartée — le médecin reformule.'
              : 'Discarded — the message is being rephrased. / Message écarté — reformulation en cours.'}
          </p>
        )}

        {ex.status === 'error' && (
          <div role="alert" className="mt-2.5 flex items-center gap-2 rounded-xl bg-rose-50 px-3 py-2.5 ring-1 ring-rose-200">
            <p className="min-w-0 flex-1 text-[12px] leading-snug text-rose-700">{ex.error ?? 'Translation failed.'}</p>
            <button
              type="button"
              onClick={onRetry}
              className="shrink-0 rounded-full bg-rose-600 px-3 py-1.5 text-[11.5px] font-semibold text-white transition hover:bg-rose-700"
            >
              Retry
            </button>
          </div>
        )}

        {ex.status === 'needs_confirmation' && (
          <ConfirmationCard exchange={ex} onConfirm={onConfirm} onDiscard={onDiscard} />
        )}
      </div>
    </div>
  )
}
