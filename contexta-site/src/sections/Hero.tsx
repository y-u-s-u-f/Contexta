import MagneticButton from "../components/MagneticButton"

export default function Hero() {
  return (
    <section id="top" className="sec-dark hero">
      <div className="wrap hero__inner">
        <p className="eyebrow hero__eyebrow reveal">Live medical interpreter</p>

        <h1 className="hero__title">
          <span className="reveal-line">
            <span>Every word,</span>
          </span>
          <span className="reveal-line">
            <span>verified.</span>
          </span>
        </h1>

        <p className="hero__sub reveal">
          A live medical interpreter that proves every translation kept its
          clinical meaning.
        </p>

        <div className="hero__actions reveal">
          <MagneticButton href="#demo" variant="solid">
            Request a demo
          </MagneticButton>
          <MagneticButton href="#how" variant="ghost">
            See how it works
          </MagneticButton>
        </div>
      </div>

      <a className="hero__cue" href="#problem" aria-label="Scroll to content">
        <span>Scroll</span>
        <span className="hero__cue-tick" aria-hidden="true" />
      </a>
    </section>
  )
}
