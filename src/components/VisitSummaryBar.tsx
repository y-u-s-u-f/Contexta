import { MIN_CLINICIAN_TURNS } from '../lib/handout'

interface Props {
  onGenerate: () => void
  /** Delivered clinician turns available to summarize — drives the disabled explanation. */
  clinicianTurns: number
  /** True while the request is in flight. */
  busy: boolean
  /** Caller's own gate (too few turns, same language on both sides, offline…). */
  disabled: boolean
  /**
   * Overrides the "not enough turns yet" explanation when the caller disabled the control
   * for a different reason — a same-language pair, say, which the endpoint rejects outright.
   */
  hint?: string
}

/**
 * Trigger for the printable bilingual visit summary. Deliberately a quiet pill rather than a
 * primary action: it belongs to the end of a visit, and the composer's Send button must stay
 * the loudest control on the screen while the conversation is still running.
 */
export default function VisitSummaryBar({ onGenerate, clinicianTurns, busy, disabled, hint }: Props) {
  const tooFewTurns = clinicianTurns < MIN_CLINICIAN_TURNS
  // An explicit reason beats a greyed-out button with no explanation: a clinician who can't
  // tell why this is dead will assume the feature is broken.
  const explanation = hint ?? (tooFewTurns ? 'Available once you have given a few instructions' : null)

  return (
    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
      <button
        type="button"
        onClick={onGenerate}
        disabled={disabled || busy}
        aria-busy={busy}
        title={
          busy
            ? 'Building the visit summary…'
            : 'Build a printable bilingual sheet of the take-home instructions'
        }
        className="flex shrink-0 items-center gap-1.5 rounded-full bg-white px-3.5 py-1.5 text-[12.5px] font-semibold text-teal-700 ring-1 ring-teal-600/25 transition hover:bg-teal-600/5 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-white dark:bg-slate-800 dark:text-teal-400 dark:ring-teal-400/30 dark:hover:bg-teal-400/10 dark:disabled:hover:bg-slate-800"
      >
        {busy ? (
          <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 animate-spin" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" aria-hidden>
            <path d="M21 12a9 9 0 1 1-6.2-8.56" />
          </svg>
        ) : (
          <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M6 9V3h12v6M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
            <path d="M6 14h12v7H6z" />
          </svg>
        )}
        {busy ? 'Building summary…' : 'Visit summary'}
      </button>

      <p className="min-w-0 text-[10.5px] leading-snug text-slate-500 dark:text-slate-400">
        {busy
          ? 'Each instruction is being back-translated and scored — usually 15-25 seconds.'
          : (explanation ?? 'Printable bilingual sheet of the take-home instructions you gave.')}
      </p>
    </div>
  )
}
