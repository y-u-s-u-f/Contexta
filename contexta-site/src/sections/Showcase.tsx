import { useEffect, useRef } from "react"
import gsap from "gsap"
import AnchorPill from "../components/AnchorPill"

export default function Showcase() {
  const stageRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const stage = stageRef.current
    if (!stage) return
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return

    const ctx = gsap.context(() => {
      const trig = { trigger: stage, start: "top bottom", end: "bottom top", scrub: true }
      const hero = stage.querySelector<HTMLElement>("[data-parallax='hero']")
      const aside = stage.querySelector<HTMLElement>("[data-parallax='aside']")
      if (hero) gsap.fromTo(hero, { y: 30 }, { y: -30, ease: "none", scrollTrigger: trig })
      if (aside) gsap.fromTo(aside, { y: 70 }, { y: -70, ease: "none", scrollTrigger: trig })
    }, stage)

    return () => ctx.revert()
  }, [])

  return (
    <section id="product" className="sec-light showcase">
      <div className="wrap">
        <p className="eyebrow showcase__eyebrow reveal">The product</p>
        <h2 className="showcase__title reveal">Proof, on every message.</h2>

        <div ref={stageRef} className="showcase__stage reveal">
          <figure className="shot shot--hero" data-parallax="hero">
            <img
              src="/shots/verified.png"
              alt="A translated message showing a verified meaning-survival score"
              width={2560}
              height={1800}
              loading="lazy"
            />
            <figcaption className="shot__badge">
              Meaning verified &middot; a 0&ndash;100 score on every translation
            </figcaption>
          </figure>

          <figure className="shot shot--aside" data-parallax="aside">
            <img
              src="/shots/conversation.png"
              alt="A bilingual clinical conversation with terminology anchors and a detected domain"
              width={2560}
              height={1800}
              loading="lazy"
            />
          </figure>

          <div className="showcase__accents" aria-hidden="true">
            <AnchorPill source="twice a day" target="deux fois par jour" />
            <AnchorPill source="SNOMED 229799001 · Twice a day" variant="code" />
            <AnchorPill source="Hematology" variant="domain" />
          </div>
        </div>
      </div>
    </section>
  )
}
