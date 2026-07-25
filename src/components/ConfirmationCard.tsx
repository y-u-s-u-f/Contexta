import { useEffect, useState } from 'react'
import type { Exchange } from '../lib/types'
import { langNative, dirOf } from '../lib/languages'
import { fetchPresence } from '../lib/api'
import { scoreColor } from './AccuracyBadge'

// Issue taxonomy — mirrors MessageBubble's issueInfo/issueBadgeCls
const ISSUE_META: Record<string, { label: string; tier: 'high' | 'moderate' | 'neutral' }> = {
  fabrication:              { label: 'Fabrication',              tier: 'high' },
  critical_omission:        { label: 'Critical omission',        tier: 'high' },
  semantic_distortion:      { label: 'Semantic distortion',      tier: 'moderate' },
  terminology_substitution: { label: 'Terminology substitution', tier: 'moderate' },
}

function issueInfo(type: string): { label: string; tier: 'high' | 'moderate' | 'neutral' } {
  return ISSUE_META[type] ?? { label: type, tier: 'neutral' }
}

function issueBadgeCls(tier: 'high' | 'moderate' | 'neutral'): string {
  if (tier === 'high')     return 'bg-rose-100 text-rose-700 ring-1 ring-rose-300/60 dark:bg-rose-500/15 dark:text-rose-300 dark:ring-rose-500/30'
  if (tier === 'moderate') return 'bg-amber-100 text-amber-700 ring-1 ring-amber-300/60 dark:bg-amber-500/15 dark:text-amber-300 dark:ring-amber-500/30'
  return 'bg-slate-100 text-slate-600 ring-1 ring-slate-200 dark:bg-slate-700/60 dark:text-slate-300 dark:ring-slate-600'
}

// Plain-language labels for the server's routing reasons.
const ROUTING_REASON_LABEL: Record<string, string> = {
  low_confidence: 'Low confidence score',
  pharmacy_terms: 'Contains medication terms',
}

interface Props {
  exchange: Exchange
  onConfirm: () => void
  onDiscard: () => void
  onEscalate: () => void
}

/**
 * High-stakes gate for translations that scored below the confidence threshold
 * (or could not be verified). The clinician must explicitly confirm or discard.
 */
export default function ConfirmationCard({ exchange, onConfirm, onDiscard, onEscalate }: Props) {
  const { score, issues, summary } = exchange
  const sourceLabel = langNative(exchange.sourceLang)
  const targetLabel = langNative(exchange.targetLang)

  // Honest pre-check: how many translators are online for this pair right now, so the
  // escalate CTA doesn't imply instant help when the queue is empty. null = still loading.
  const [online, setOnline] = useState<number | null>(null)
  const recommended = exchange.routing?.recommended
  useEffect(() => {
    if (!recommended) return
    let alive = true
    fetchPresence(exchange.sourceLang, exchange.targetLang).then((n) => {
      if (alive) setOnline(n)
    })
    return () => {
      alive = false
    }
  }, [recommended, exchange.sourceLang, exchange.targetLang])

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

      {/* Human-review routing: recommendation only — confirm/discard stay fully available. */}
      {exchange.routing?.recommended && (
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
            <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
            <circle cx="9" cy="7" r="4" />
            <path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" />
          </svg>
          <div className="min-w-0 flex-1">
            <p className="text-[13px] font-bold text-sky-900 dark:text-sky-200">Human review recommended</p>
            <p className="text-[11px] text-sky-800/80 dark:text-sky-300/80">
              {exchange.routing.reasons.map((r) => ROUTING_REASON_LABEL[r] ?? r).join(' · ') || 'Flagged by the routing check'}
            </p>
            {online !== null && (
              <p className="mt-0.5 text-[10.5px] font-medium text-sky-700/80 dark:text-sky-300/70">
                {online === 0
                  ? 'No translator online right now — your request will be queued.'
                  : `${online === 1 ? '1 translator' : `${online} translators`} online now`}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onEscalate}
            className="shrink-0 rounded-full bg-sky-700 px-4 py-2 text-[13px] font-semibold text-white shadow-sm shadow-sky-700/30 transition hover:bg-sky-800"
          >
            Send to human translator
          </button>
        </div>
      )}

      <div className="flex justify-end gap-2 border-t border-amber-200/60 bg-white/50 px-4 py-3 dark:border-amber-500/25 dark:bg-slate-900/30">
        <button
          type="button"
          onClick={onDiscard}
          className="rounded-full px-4 py-2 text-[13px] font-semibold text-rose-600 ring-1 ring-rose-200 transition hover:bg-rose-50 dark:text-rose-400 dark:ring-rose-500/30 dark:hover:bg-rose-500/10"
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
