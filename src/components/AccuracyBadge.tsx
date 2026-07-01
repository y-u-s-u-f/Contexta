interface Props {
  score: number | null
  size?: number
}

export function scoreColor(score: number): string {
  if (score >= 90) return '#059669' // emerald-600
  if (score >= 70) return '#d97706' // amber-600
  return '#e11d48' // rose-600
}

/** Circular meaning-survival gauge. */
export default function AccuracyBadge({ score, size = 38 }: Props) {
  if (score === null) {
    return (
      <span
        className="flex items-center justify-center rounded-full bg-slate-100 text-[9px] font-bold tracking-wide text-slate-400 ring-1 ring-slate-200"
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
        <circle cx="18" cy="18" r={r} fill="none" stroke="#e2e8f0" strokeWidth="3.2" />
        <circle
          cx="18"
          cy="18"
          r={r}
          fill="none"
          stroke={color}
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
