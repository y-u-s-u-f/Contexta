import { useEffect, useRef } from "react"
import type { ReactNode } from "react"
import gsap from "gsap"

interface MagneticButtonProps {
  children: ReactNode
  href?: string
  variant?: "solid" | "ghost"
  onClick?: () => void
}

const HALO = 80
const STRENGTH = 0.3

export default function MagneticButton({
  children,
  href,
  variant = "solid",
  onClick,
}: MagneticButtonProps) {
  const elRef = useRef<HTMLElement | null>(null)

  useEffect(() => {
    const el = elRef.current
    if (!el) return
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return

    const ctx = gsap.context(() => {
      const xTo = gsap.quickTo(el, "x", { duration: 0.5, ease: "power3.out" })
      const yTo = gsap.quickTo(el, "y", { duration: 0.5, ease: "power3.out" })

      const onMove = (e: MouseEvent) => {
        const rect = el.getBoundingClientRect()
        const dx = e.clientX - (rect.left + rect.width / 2)
        const dy = e.clientY - (rect.top + rect.height / 2)
        const inside =
          Math.abs(dx) < rect.width / 2 + HALO &&
          Math.abs(dy) < rect.height / 2 + HALO
        if (inside) {
          xTo(dx * STRENGTH)
          yTo(dy * STRENGTH)
        } else {
          xTo(0)
          yTo(0)
        }
      }

      window.addEventListener("mousemove", onMove)
      return () => window.removeEventListener("mousemove", onMove)
    })

    return () => ctx.revert()
  }, [])

  const setRef = (node: HTMLElement | null) => {
    elRef.current = node
  }

  const className = `mag-btn mag-btn--${variant}`
  const inner = <span className="mag-btn__label">{children}</span>

  if (href) {
    return (
      <a ref={setRef} href={href} className={className} onClick={onClick}>
        {inner}
      </a>
    )
  }

  return (
    <button ref={setRef} type="button" className={className} onClick={onClick}>
      {inner}
    </button>
  )
}
