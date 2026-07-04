import type { Exchange } from '../lib/types'
import { langNative, dirOf } from '../lib/languages'
import { scoreColor } from './AccuracyBadge'

interface Props {
  exchange: Exchange
  onConfirm: () => void
  onDiscard: () => void
}

/**
 * High-stakes gate for translations that scored below the confidence threshold
 * (or could not be verified). The clinician must explicitly confirm or discard.
 */
export default function ConfirmationCard({ exchange, onConfirm, onDiscard }: Props) {
  const { score, issues, summary } = exchange
  const sourceLabel = langNative(exchange.sourceLang)
  const targetLabel = langNative(exchange.targetLang)

  return (
    <div role="alert" className="mt-3 overflow-hidden rounded-xl border border-amber-300/80 bg-amber-50/90">
      <div className="flex items-center gap-2.5 border-b border-amber-200/80 px-4 py-2.5">
        <svg
          viewBox="0 0 24 24"
          className="h-4.5 w-4.5 shrink-0 text-amber-600"
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden
        >
          <path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0ZM12 9v4m0 4h.01" />
        </svg>
        <div className="min-w-0">
          <p className="text-[13px] font-bold text-amber-900">Accuracy check required</p>
          <p className="truncate text-[11px] text-amber-800/80">
            {score === null
              ? 'This phrase could not be verified automatically.'
              : `Only ${score}% of the meaning verifiably survived — review before showing the patient.`}
          </p>
        </div>
        {score !== null && (
          <span
            className="ml-auto rounded-full bg-white px-2.5 py-1 text-sm font-bold ring-1 ring-amber-200"
            style={{ color: scoreColor(score) }}
          >
            {score}%
          </span>
        )}
      </div>

      <div className="grid gap-3 px-4 py-3 sm:grid-cols-2">
        <div>
          <p className="mb-1 text-[10px] font-bold tracking-widest text-amber-800/70 uppercase">
            Original · {sourceLabel}
          </p>
          <p className="text-[13px] leading-relaxed text-slate-800" lang={exchange.sourceLang} dir={dirOf(exchange.sourceLang)}>{exchange.original}</p>
        </div>
        <div>
          <p className="mb-1 text-[10px] font-bold tracking-widest text-amber-800/70 uppercase">
            Heard back as · {sourceLabel}
          </p>
          <p className="text-[13px] leading-relaxed text-slate-800" lang={exchange.sourceLang} dir={dirOf(exchange.sourceLang)}>{exchange.backTranslation || '—'}</p>
        </div>
        <div className="sm:col-span-2">
          <p className="mb-1 text-[10px] font-bold tracking-widest text-amber-800/70 uppercase">
            Proposed translation · {targetLabel}
          </p>
          <p className="text-[13px] leading-relaxed text-slate-600 italic" lang={exchange.targetLang} dir={dirOf(exchange.targetLang)}>{exchange.translation}</p>
        </div>
      </div>

      {(issues.length > 0 || summary) && (
        <div className="space-y-1.5 border-t border-amber-200/60 px-4 py-2.5">
          {issues.map((issue, i) => (
            <p key={i} className="flex items-start gap-2 text-[12px] leading-snug text-amber-900">
              <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-rose-500" />
              <span>
                <span className="font-bold uppercase tracking-wide text-rose-600">{issue.type}</span> — {issue.detail}
              </span>
            </p>
          ))}
          {issues.length === 0 && summary && <p className="text-[12px] text-amber-900">{summary}</p>}
        </div>
      )}

      <div className="flex justify-end gap-2 border-t border-amber-200/60 bg-white/50 px-4 py-3">
        <button
          type="button"
          onClick={onDiscard}
          className="rounded-full px-4 py-2 text-[13px] font-semibold text-rose-600 ring-1 ring-rose-200 transition hover:bg-rose-50"
        >
          Discard &amp; rephrase
        </button>
        <button
          type="button"
          onClick={onConfirm}
          className="rounded-full bg-teal-700 px-4 py-2 text-[13px] font-semibold text-white shadow-sm shadow-teal-700/30 transition hover:bg-teal-800"
        >
          Confirm &amp; display
        </button>
      </div>
    </div>
  )
}
