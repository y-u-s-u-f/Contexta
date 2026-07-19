interface RiskChip {
  from: string
  to: string
  note: string
}

const RISKS: RiskChip[] = [
  { from: "no", to: "∅", note: "negation lost" },
  { from: "left", to: "right", note: "laterality" },
  { from: "twice a day", to: "5× a day", note: "dose" },
]

export default function Problem() {
  return (
    <section id="problem" className="sec-dark problem">
      <div className="wrap">
        <p className="eyebrow problem__eyebrow reveal">The problem</p>

        <h2 className="problem__title">
          <span className="reveal-line">
            <span>Fluent isn&rsquo;t the</span>
          </span>
          <span className="reveal-line">
            <span>same as right.</span>
          </span>
        </h2>

        <div className="problem__body">
          <p className="reveal">
            Generic translation reads perfectly even when it&rsquo;s wrong. In
            medicine, that&rsquo;s the dangerous failure mode: a dropped
            &ldquo;not,&rdquo; a flipped left-for-right, a dose that shifts by a
            decimal.
          </p>
          <p className="reveal">
            Contexta treats a mistranslation as a safety event &mdash; not a
            typo.
          </p>
        </div>

        <ul className="risk-row reveal" aria-label="Examples of clinical corruption">
          {RISKS.map((r) => (
            <li key={r.note} className="risk-chip">
              <span className="risk-chip__pair">
                <span className="risk-chip__from">{r.from}</span>
                <span className="risk-chip__arrow" aria-hidden="true">
                  →
                </span>
                <span className="risk-chip__to">{r.to}</span>
              </span>
              <span className="risk-chip__note">{r.note}</span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}
