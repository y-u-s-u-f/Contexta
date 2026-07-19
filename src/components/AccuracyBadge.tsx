interface Props {
  score: number | null
  size?: number
  // 'human_verified' → sky badge with a person-check; 'escalated' → pulsing pending badge.
  variant?: 'human_verified' | 'escalated'
}

// Resolved in index.css: -600 shades in light mode, -400 under .dark.
export function scoreColor(score: number | null): string {
  if (score === null) return 'var(--score-low)' // rose — unverified
  if (score >= 95) return 'var(--score-high)' // emerald — high confidence
  if (score >= 90) return 'var(--score-mid)' // amber — borderline auto-delivered
  return 'var(--score-low)' // rose — below threshold
}

/** Circular meaning-survival gauge. */
export default function AccuracyBadge({ score, size = 38, variant }: Props) {
  if (variant === 'human_verified') {
    return (
      <span
        className="flex shrink-0 items-center justify-center rounded-full bg-sky-50 text-sky-600 ring-1 ring-sky-200 dark:bg-sky-500/15 dark:text-sky-400 dark:ring-sky-500/30"
        style={{ width: size, height: size }}
        title="Human verified — corrected by a professional translator"
      >
        <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
          <circle cx="9" cy="7" r="4" />
          <path d="m16 11 2 2 4-4" />
        </svg>
      </span>
    )
  }
  if (variant === 'escalated') {
    return (
      <span
        className="flex shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-400 ring-1 ring-slate-200 dark:bg-slate-700/60 dark:text-slate-400 dark:ring-slate-600"
        style={{ width: size, height: size }}
        title="Waiting for human translator"
      >
        <svg viewBox="0 0 24 24" className="h-4 w-4 animate-pulse" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <circle cx="12" cy="12" r="9" />
          <path d="M12 7v5l3 2" />
        </svg>
      </span>
    )
  }
  if (score === null) {
    return (
      <span
        className="flex items-center justify-center rounded-full bg-rose-50 text-[9px] font-bold tracking-wide text-rose-400 ring-1 ring-rose-200 dark:bg-rose-950/40 dark:text-rose-400 dark:ring-rose-500/30"
        style={{ width: size, height: size }}
        title="Automatic verification unavailable"
      >
        —
      </span>
    )
  }
  const r = 15.5
  const c = 2 * Math.PI * r
  const color = scoreColor(score)
  return (
    <span
      className="relative inline-flex shrink-0"
      style={{ width: size, height: size }}
      title={`Meaning survival: ${score}% — scored by comparing the original against an independent back-translation`}
    >
      <svg viewBox="0 0 36 36" className="-rotate-90" width={size} height={size}>
        <circle cx="18" cy="18" r={r} fill="none" className="stroke-slate-200 dark:stroke-slate-700" strokeWidth="3.2" />
        <circle
          cx="18"
          cy="18"
          r={r}
          fill="none"
          style={{ stroke: color }} // style, not attribute: var() doesn't resolve in presentation attributes
          strokeWidth="3.2"
          strokeLinecap="round"
          strokeDasharray={`${(c * score) / 100} ${c}`}
        />
      </svg>
      <span className="absolute inset-0 flex items-center justify-center text-[11px] font-bold" style={{ color }}>
        {score}
      </span>
    </span>
  )
}
