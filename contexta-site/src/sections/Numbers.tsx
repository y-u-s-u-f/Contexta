import { useEffect, useRef } from "react"
import gsap from "gsap"

interface CountStatProps {
  to: number
  label: string
  sub?: string
}

function CountStat({ to, label, sub }: CountStatProps) {
  const numRef = useRef<HTMLSpanElement | null>(null)

  useEffect(() => {
    const el = numRef.current
    if (!el) return
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      el.textContent = String(to)
      return
    }
    const ctx = gsap.context(() => {
      const state = { v: 0 }
      gsap.to(state, {
        v: to,
        duration: 1.4,
        ease: "power3.out",
        onUpdate: () => {
          el.textContent = String(Math.round(state.v))
        },
        scrollTrigger: { trigger: el, start: "top 85%", once: true },
      })
    }, el)
    return () => ctx.revert()
  }, [to])

  return (
    <div className="stat reveal">
      <span ref={numRef} className="stat__num num">
        0
      </span>
      <span className="stat__label">{label}</span>
      {sub && <span className="stat__sub">{sub}</span>}
    </div>
  )
}

const STANDARDS = ["SNOMED CT", "ICD-10", "MeSH"]

const LANGUAGES = [
  "English",
  "Français",
  "Español",
  "العربية",
  "中文",
  "हिन्दी",
  "اردو",
  "Português",
  "Русский",
  "Deutsch",
  "Türkçe",
]

export default function Numbers() {
  return (
    <section id="languages" className="sec-light numbers">
      <div className="wrap">
        <p className="eyebrow numbers__eyebrow reveal">Reach &amp; rigor</p>

        <div className="numbers__grid">
          <CountStat to={11} label="languages" sub="any-to-any" />
          <CountStat to={14} label="clinical specialties" />

          <div className="stat stat--standards reveal">
            <div className="standards">
              {STANDARDS.map((s) => (
                <span key={s} className="standards__mark">
                  {s}
                </span>
              ))}
            </div>
            <span className="stat__label">coded to recognised standards</span>
          </div>
        </div>

        <p className="numbers__statement reveal">
          A verified score on every message.
        </p>

        <p className="numbers__langs reveal" aria-label="Supported languages">
          {LANGUAGES.map((lang, i) => (
            <span key={lang}>
              {i > 0 && <span className="numbers__sep" aria-hidden="true"> · </span>}
              <span className="numbers__lang">{lang}</span>
            </span>
          ))}
        </p>
      </div>
    </section>
  )
}
