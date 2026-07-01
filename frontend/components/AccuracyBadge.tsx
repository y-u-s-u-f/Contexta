import type { AccuracyBadgeProps } from "@/lib/types";

/**
 * Accuracy badge — sits ON THE TRANSLATION EVENT (not on a language bubble).
 *
 * Semantic color ONLY:
 *   - GREEN (bg-pass)    when status "ok"               → score >= 90
 *   - AMBER (bg-confirm) when status "confirm_required" → score < 90
 *
 * `cacheHit` is a subtle secondary signal (a small dot + a11y label), never a
 * new color — it borrows the same semantic tint so nothing decorative is added.
 */
export default function AccuracyBadge({ score, status, cacheHit }: AccuracyBadgeProps) {
  const passing = status === "ok";
  const label = `Accuracy ${score} percent, ${
    passing ? "passing" : "confirm required"
  }${cacheHit ? ", from cache" : ""}`;

  return (
    <span
      role="status"
      aria-label={label}
      title={cacheHit ? "From cache" : undefined}
      className={[
        "inline-flex items-center gap-1.5 rounded-full px-3 py-1",
        "text-sm font-semibold leading-none text-white",
        passing ? "bg-pass" : "bg-confirm",
      ].join(" ")}
    >
      {cacheHit && (
        <span
          aria-hidden="true"
          className="h-1.5 w-1.5 rounded-full bg-white/70"
        />
      )}
      <span aria-hidden="true">{score}%</span>
    </span>
  );
}
