import { useEffect, useState } from 'react'
import type { Exchange } from '../lib/types'
import { langNative, dirOf } from '../lib/languages'
import { fetchPresence } from '../lib/api'
import { issueInfo, issueBadgeCls, rephraseHint } from '../lib/issues'
import { scoreColor } from './AccuracyBadge'

interface Props {
  exchange: Exchange
  onConfirm: () => void
  onDiscard: () => void
  onEscalate: () => void
}

/**
 * High-stakes gate for translations that scored below the confidence threshold
 * (or could not be verified). The clinician must explicitly confirm or discard.
 *
 * Rephrasing is the primary action, not escalation. A low score is usually a sentence
 * problem — split mid-thought, too long, idiomatic — and saying it again plainly fixes it in
 * seconds, where a human translator is minutes away at best and unstaffed at worst. The
 * human route stays one click away for the cases rewording cannot rescue.
 */
export default function ConfirmationCard({ exchange, onConfirm, onDiscard, onEscalate }: Props) {
  const { score, issues, summary } = exchange
  const sourceLabel = langNative(exchange.sourceLang)
  const targetLabel = langNative(exchange.targetLang)
  const hint = rephraseHint(issues, exchange.routing?.reasons ?? [])

  // Honest pre-check: how many translators are online for this pair right now, so the
  // escalate link doesn't imply instant help when the queue is empty. null = still loading.
  const [online, setOnline] = useState<number | null>(null)
  useEffect(() => {
    let alive = true
    fetchPresence(exchange.sourceLang, exchange.targetLang).then((n) => {
      if (alive) setOnline(n)
    })
    return () => {
      alive = false
    }
  }, [exchange.sourceLang, exchange.targetLang])

  return (
    <div role="alert" className="mt-3 overflow-hidden rounded-xl border border-amber-300/80 bg-amber-50/90 dark:border-amber-500/40 dark:bg-amber-500/10">
      <div className="flex items-center gap-2.5 border-b border-amber-200/80 px-4 py-2.5 dark:border-amber-500/25">
        <svg
          viewBox="0 0 24 24"
          className="h-4.5 w-4.5 shrink-0 text-amber-600 dark:text-amber-400"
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
          <p className="text-[13px] font-bold text-amber-900 dark:text-amber-200">Accuracy check required</p>
          <p className="truncate text-[11px] text-amber-800/80 dark:text-amber-300/80">
            {score === null
              ? 'This phrase could not be verified automatically.'
              : `Only ${score}% of the meaning verifiably survived — review before showing the patient.`}
          </p>
        </div>
        {score !== null && (
          <span
            className="ml-auto rounded-full bg-white px-2.5 py-1 text-sm font-bold ring-1 ring-amber-200 dark:bg-slate-800 dark:ring-amber-500/30"
            style={{ color: scoreColor(score) }}
          >
            {score}%
          </span>
        )}
      </div>

      <div className="grid gap-3 px-4 py-3 sm:grid-cols-2">
        <div>
          <p className="mb-1 text-[10px] font-bold tracking-widest text-amber-800/70 uppercase dark:text-amber-300/70">
            Original · {sourceLabel}
          </p>
          <p className="text-[13px] leading-relaxed text-slate-800 dark:text-slate-200" lang={exchange.sourceLang} dir={dirOf(exchange.sourceLang)}>{exchange.original}</p>
        </div>
        <div>
          <p className="mb-1 text-[10px] font-bold tracking-widest text-amber-800/70 uppercase dark:text-amber-300/70">
            Heard back as · {sourceLabel}
          </p>
          <p className="text-[13px] leading-relaxed text-slate-800 dark:text-slate-200" lang={exchange.sourceLang} dir={dirOf(exchange.sourceLang)}>{exchange.backTranslation || '—'}</p>
        </div>
        <div className="sm:col-span-2">
          <p className="mb-1 text-[10px] font-bold tracking-widest text-amber-800/70 uppercase dark:text-amber-300/70">
            Proposed translation · {targetLabel}
          </p>
          <p className="text-[13px] leading-relaxed text-slate-600 italic dark:text-slate-300" lang={exchange.targetLang} dir={dirOf(exchange.targetLang)}>{exchange.translation}</p>
        </div>
      </div>

      {(issues.length > 0 || summary) && (
        <div className="border-t border-amber-200/60 px-4 py-2.5 dark:border-amber-500/25">
          {issues.length > 0 && (
            <>
              <p className="mb-1.5 text-[10px] font-bold tracking-widest text-amber-800/70 uppercase dark:text-amber-300/70">
                Issues flagged
              </p>
              <div className="space-y-1.5">
                {issues.map((issue, i) => {
                  const { label, tier } = issueInfo(issue.type)
                  const cls = issueBadgeCls(tier)
                  return (
                    <div key={i} className="flex flex-wrap items-baseline gap-1.5">
                      <span className={`shrink-0 rounded-full px-2 py-0.5 text-[9.5px] font-bold tracking-wide uppercase ${cls}`}>
                        {label}
                      </span>
                      {tier !== 'neutral' && (
                        <span className={`shrink-0 rounded-full px-1.5 py-0.5 text-[8.5px] font-bold tracking-wide uppercase ${cls}`}>
                          {tier === 'high' ? 'HIGH' : 'MODERATE'}
                        </span>
                      )}
                      <span className="text-[12px] leading-snug text-amber-900 dark:text-amber-200">{issue.detail}</span>
                    </div>
                  )
                })}
              </div>
            </>
          )}
          {issues.length === 0 && summary && <p className="text-[12px] text-amber-900 dark:text-amber-200">{summary}</p>}
        </div>
      )}

      {/* The recommended fix. Not gated on `routing.recommended`: anything that reached this
          card scored below the threshold, and rewording is worth offering for all of it. */}
      <div role="status" className="flex flex-wrap items-center gap-2.5 border-t border-amber-200/60 bg-sky-50/80 px-4 py-3 dark:border-amber-500/25 dark:bg-sky-500/10">
        <svg
          viewBox="0 0 24 24"
          className="h-4.5 w-4.5 shrink-0 text-sky-700 dark:text-sky-400"
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden
        >
          <path d="M12 20h9M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" />
        </svg>
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-bold text-sky-900 dark:text-sky-200">Try rephrasing</p>
          <p className="text-[11px] text-sky-800/80 dark:text-sky-300/80">{hint}</p>
        </div>
        <button
          type="button"
          onClick={onDiscard}
          className="shrink-0 rounded-full bg-sky-700 px-4 py-2 text-[13px] font-semibold text-white shadow-sm shadow-sky-700/30 transition hover:bg-sky-800"
        >
          Rephrase &amp; try again
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-amber-200/60 bg-white/50 px-4 py-3 dark:border-amber-500/25 dark:bg-slate-900/30">
        {/* Still one click away, for the cases rewording cannot rescue. The presence line is
            deliberately adjacent: an unstaffed queue should be visible before the click. */}
        <button
          type="button"
          onClick={onEscalate}
          className="rounded-full px-2.5 py-1 text-[12px] font-semibold text-sky-700 underline-offset-2 transition hover:bg-sky-50 hover:underline dark:text-sky-300 dark:hover:bg-sky-500/10"
        >
          Queue for a human translator →
        </button>
        {online !== null && (
          <span className="text-[10.5px] font-medium text-slate-500 dark:text-slate-400">
            {online === 0
              ? 'None online right now — it will wait in the queue.'
              : `${online === 1 ? '1 translator' : `${online} translators`} online now`}
          </span>
        )}
        <button
          type="button"
          onClick={onConfirm}
          className="ml-auto rounded-full bg-teal-700 px-4 py-2 text-[13px] font-semibold text-white shadow-sm shadow-teal-700/30 transition hover:bg-teal-800"
        >
          Confirm &amp; display
        </button>
      </div>
    </div>
  )
}
