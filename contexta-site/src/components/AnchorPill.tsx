interface AnchorPillProps {
  source: string
  target?: string
  variant?: "term" | "code" | "domain"
}

function ShieldCheck() {
  return (
    <svg
      className="anchor-pill__icon"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M12 3l7 3v5c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6l7-3z"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
      <path
        d="M9 12l2 2 4-4.5"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

function CodeTag() {
  return (
    <svg
      className="anchor-pill__icon"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M9 6L4 12l5 6M15 6l5 6-5 6"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

export default function AnchorPill({
  source,
  target,
  variant = "term",
}: AnchorPillProps) {
  return (
    <span className={`anchor-pill anchor-pill--${variant}`}>
      {variant === "domain" ? (
        <span className="anchor-pill__dot" aria-hidden="true" />
      ) : variant === "code" ? (
        <CodeTag />
      ) : (
        <ShieldCheck />
      )}
      <span className="anchor-pill__text">
        <span className="anchor-pill__source">{source}</span>
        {target && variant === "term" && (
          <>
            <span className="anchor-pill__arrow" aria-hidden="true">
              →
            </span>
            <span className="anchor-pill__target">{target}</span>
          </>
        )}
      </span>
    </span>
  )
}
