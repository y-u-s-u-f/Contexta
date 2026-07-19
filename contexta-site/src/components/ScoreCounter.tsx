import { useEffect, useRef, useState } from "react"
import gsap from "gsap"

interface ScoreCounterProps {
  label?: string
}

export default function ScoreCounter({
  label = "meaning survival",
}: ScoreCounterProps) {
  const rootRef = useRef<HTMLDivElement | null>(null)
  const numRef = useRef<HTMLSpanElement | null>(null)
  const [verified, setVerified] = useState(false)

  useEffect(() => {
    const root = rootRef.current
    const numEl = numRef.current
    if (!root || !numEl) return

    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      numEl.textContent = "100"
      setVerified(true)
      return
    }

    const ctx = gsap.context(() => {
      const state = { v: 0 }
      const render = () => {
        numEl.textContent = String(Math.round(state.v))
      }
      const tl = gsap.timeline({
        scrollTrigger: { trigger: root, start: "top 80%", once: true },
      })
      // 0 -> 99: the machine is confident but not yet committed.
      tl.to(state, {
        v: 99,
        duration: 1.5,
        ease: "power3.out",
        onUpdate: render,
      })
        // Hold at 99 — the deliberate pause before verification commits.
        .to({}, { duration: 0.26 })
        // A single discrete tick to 100, then flip to verified.
        .add(() => {
          numEl.textContent = "100"
          setVerified(true)
        })
    }, root)

    return () => ctx.revert()
  }, [])

  return (
    <div
      ref={rootRef}
      className="score"
      data-state={verified ? "verified" : "counting"}
    >
      <span className="score__ring" aria-hidden="true" />
      <div className="score__value num">
        <span ref={numRef} aria-hidden="true">
          0
        </span>
        <span className="score__unit">/100</span>
      </div>
      <div className="score__meta">
        <span className="score__label">{label}</span>
        <span className="score__verified">
          <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
            <path
              d="M4 10.5l3.5 3.5L16 6"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          Meaning verified
        </span>
      </div>
    </div>
  )
}
