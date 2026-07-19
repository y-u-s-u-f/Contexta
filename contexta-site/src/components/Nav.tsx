import { useEffect, useRef, useState } from "react"
import { scroll } from "../lib/scrollStore"

function Wordmark() {
  return (
    <a className="nav__brand" href="#top" aria-label="Contexta Health — home">
      <span className="nav__mark" aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="none">
          <path
            d="M3 12h4l2-5 3.5 10 2-5H21"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </span>
      <span className="nav__word">
        Contexta<span className="nav__word-sub">HEALTH</span>
      </span>
    </a>
  )
}

export default function Nav() {
  const [scrolled, setScrolled] = useState(false)
  const ref = useRef<HTMLElement>(null)

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 80)
    onScroll()
    window.addEventListener("scroll", onScroll, { passive: true })

    // theme-aware: switch to ink-on-paper once the page has dawned to light
    let raf = 0
    let light = false
    const loop = () => {
      const isLight = scroll.light > 0.5
      if (isLight !== light) {
        light = isLight
        ref.current?.classList.toggle("nav--light", isLight)
      }
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)

    return () => {
      window.removeEventListener("scroll", onScroll)
      cancelAnimationFrame(raf)
    }
  }, [])

  return (
    <header ref={ref} className={`nav${scrolled ? " is-scrolled" : ""}`}>
      <div className="nav__inner">
        <Wordmark />
        <nav className="nav__links" aria-label="Primary">
          <a href="#how">How it works</a>
          <a href="#safety">The safety net</a>
          <a href="#languages">Languages</a>
        </nav>
        <a className="nav__cta" href="#demo">
          Request a demo
        </a>
      </div>
    </header>
  )
}
