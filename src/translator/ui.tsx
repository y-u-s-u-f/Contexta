// Small shared presentational pieces for the translator dashboard.
import type { Lang, SuspectSpan } from '../lib/types'
import { langNative } from '../lib/languages'

/** Human labels + color class per suspect-span reason (classes in translator.css). */
export const REASON_META: Record<SuspectSpan['reason'], { label: string; markClass: string; dotClass: string }> = {
  pharmacy: { label: 'Pharmacy term', markClass: 't-mark-pharmacy', dotClass: 't-dot-pharmacy' },
  anchor_mismatch: { label: 'Anchor mismatch', markClass: 't-mark-anchor', dotClass: 't-dot-anchor' },
  judge_issue: { label: 'Judge issue', markClass: 't-mark-judge', dotClass: 't-dot-judge' },
}

/** "low_confidence,pharmacy" → ["Low confidence", "Pharmacy"]. Unknown tokens pass through prettified. */
export function triggerLabels(trigger: string): string[] {
  return (trigger ?? '')
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean)
    .map((t) => {
      const k = t.toLowerCase()
      if (k.includes('pharmacy')) return 'Pharmacy'
      if (k.includes('manual')) return 'Manual'
      if (k.includes('low') || k.includes('confidence') || k.includes('score')) return 'Low confidence'
      return t.replace(/_/g, ' ')
    })
}

function triggerClass(label: string): string {
  if (label === 'Pharmacy')
    return 'bg-rose-100 text-rose-700 ring-1 ring-rose-300/60 dark:bg-rose-500/15 dark:text-rose-300 dark:ring-rose-500/30'
  if (label === 'Manual')
    return 'bg-indigo-100 text-indigo-700 ring-1 ring-indigo-300/60 dark:bg-indigo-500/15 dark:text-indigo-300 dark:ring-indigo-500/30'
  return 'bg-amber-100 text-amber-700 ring-1 ring-amber-300/60 dark:bg-amber-500/15 dark:text-amber-300 dark:ring-amber-500/30'
}

export function TriggerBadges({ trigger }: { trigger: string }) {
  const labels = triggerLabels(trigger)
  if (labels.length === 0) return null
  return (
    <span className="flex flex-wrap gap-1">
      {labels.map((label, i) => (
        <span
          key={`${label}-${i}`}
          className={`rounded-full px-2 py-0.5 text-[9.5px] font-bold tracking-wide uppercase ${triggerClass(label)}`}
        >
          {label}
        </span>
      ))}
    </span>
  )
}

/** Compact judge-score pill; tiers follow the app-wide --score-* tokens. */
export function ScorePill({ score }: { score: number | null }) {
  const tier = score === null ? 'low' : score >= 95 ? 'high' : score >= 90 ? 'mid' : 'low'
  return (
    <span className={`t-score t-score-${tier}`} title="Judge score — meaning survival vs. independent back-translation">
      {score ?? '—'}
    </span>
  )
}

export function PairLabel({ sourceLang, targetLang }: { sourceLang: Lang; targetLang: Lang }) {
  return (
    <span
      className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-600 ring-1 ring-slate-900/10 dark:bg-slate-800 dark:text-slate-300 dark:ring-white/10"
      title={`${langNative(sourceLang)} → ${langNative(targetLang)}`}
    >
      {sourceLang.toUpperCase()} <span className="text-teal-700 dark:text-teal-400">→</span> {targetLang.toUpperCase()}
    </span>
  )
}

/** createdAt may arrive as epoch millis or an ISO string — normalize to millis. */
export function toMs(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  const parsed = Date.parse(String(value))
  return Number.isFinite(parsed) ? parsed : Date.now()
}

export function fmtAge(createdAt: unknown, now: number): string {
  const s = Math.max(0, Math.floor((now - toMs(createdAt)) / 1000))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m`
  return `${Math.floor(m / 60)}h ${m % 60}m`
}
