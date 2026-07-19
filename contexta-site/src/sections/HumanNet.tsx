import { useEffect, useRef } from "react"
import gsap from "gsap"

export default function HumanNet() {
  const stageRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const stage = stageRef.current
    if (!stage) return
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return

    const ctx = gsap.context(() => {
      const trig = { trigger: stage, start: "top bottom", end: "bottom top", scrub: true }
      const back = stage.querySelector<HTMLElement>("[data-parallax='back']")
      const front = stage.querySelector<HTMLElement>("[data-parallax='front']")
      if (back) gsap.fromTo(back, { y: 40 }, { y: -40, ease: "none", scrollTrigger: trig })
      if (front) gsap.fromTo(front, { y: 80 }, { y: -80, ease: "none", scrollTrigger: trig })
    }, stage)

    return () => ctx.revert()
  }, [])

  return (
    <section id="safety" className="sec-light humannet">
      <div className="wrap humannet__grid">
        <div className="humannet__copy">
          <p className="eyebrow humannet__eyebrow reveal">The human safety net</p>
          <h2 className="humannet__title reveal">When it isn&rsquo;t sure, a person is.</h2>
          <p className="humannet__body reveal">
            Low-confidence or medication-heavy exchanges are flagged. One tap
            sends them to a real human translator who reviews and corrects the AI
            draft &mdash; live, without interrupting the conversation.
          </p>
        </div>

        <div ref={stageRef} className="humannet__stage reveal">
          <figure className="shot shot--back" data-parallax="back">
            <img
              src="/shots/review.png"
              alt="A human translator reviewing a flagged exchange with suspect words highlighted"
              width={2560}
              height={1800}
              loading="lazy"
            />
          </figure>
          <figure className="shot shot--front" data-parallax="front">
            <img
              src="/shots/correct.png"
              alt="The AI draft being corrected in place before it returns to the clinician"
              width={2560}
              height={1800}
              loading="lazy"
            />
          </figure>

          <span className="callout callout--a">Suspect words, highlighted</span>
          <span className="callout callout--b">Corrected in place</span>
          <span className="callout callout--c">Back to the clinician, verified</span>
        </div>
      </div>
    </section>
  )
}
