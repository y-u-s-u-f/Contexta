import MagneticButton from "../components/MagneticButton"

export default function Close() {
  return (
    <section id="demo" className="sec-light close">
      <div className="wrap close__inner">
        <h2 className="close__title reveal">Translate with proof.</h2>

        <div className="close__cta reveal">
          <MagneticButton href="#demo" variant="solid">
            Request a demo
          </MagneticButton>
        </div>

        <p className="close__guardrail reveal">
          Contexta translates. It never diagnoses.
        </p>
      </div>

      <footer className="footer">
        <div className="wrap footer__inner">
          <a className="footer__brand" href="#top" aria-label="Contexta Health — home">
            <span className="footer__mark" aria-hidden="true">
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
            <span className="footer__word">Contexta</span>
          </a>

          <p className="footer__line">Contexta Health &middot; contexta.health</p>

          <nav className="footer__links" aria-label="Footer">
            <a href="#privacy">Privacy</a>
            <a href="#contact">Contact</a>
          </nav>
        </div>
      </footer>
    </section>
  )
}
