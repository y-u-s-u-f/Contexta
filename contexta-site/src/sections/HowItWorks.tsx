import AnchorPill from "../components/AnchorPill"
import ScoreCounter from "../components/ScoreCounter"

interface Node {
  n: string
  title: string
  body: string
}

const NODES: Node[] = [
  {
    n: "01",
    title: "Translate",
    body: "The message is translated with medical context and a verified glossary of clinical terms.",
  },
  {
    n: "02",
    title: "Back-translate",
    body: "A second, independent model translates it back — blind. No context, no hint it's a check. That isolation is what makes it mean something.",
  },
  {
    n: "03",
    title: "Verify",
    body: "A third model scores how well the clinical meaning survived, 0–100. Below the line, a human confirms first.",
  },
]

export default function HowItWorks() {
  return (
    <section id="how" className="sec-dark how">
      <div className="wrap">
        <p className="eyebrow how__eyebrow reveal">How it works</p>

        <h2 className="how__title">
          <span className="reveal-line">
            <span>Translate. Back-translate.</span>
          </span>
          <span className="reveal-line">
            <span>Verify.</span>
          </span>
        </h2>

        <ol className="how__flow">
          {NODES.map((node) => (
            <li key={node.n} className="how-node reveal">
              <span className="how-node__num num">{node.n}</span>
              <h3 className="how-node__title">{node.title}</h3>
              <p className="how-node__body">{node.body}</p>
            </li>
          ))}
        </ol>

        <div className="how__proof reveal">
          <ScoreCounter label="meaning survival" />
          <div className="how__proof-side">
            <AnchorPill source="twice a day" target="deux fois par jour" />
            <p className="how__gate">
              <span className="how__gate-dot" aria-hidden="true" />
              Under 90%, the translation is held &mdash; not delivered.
            </p>
          </div>
        </div>
      </div>
    </section>
  )
}
