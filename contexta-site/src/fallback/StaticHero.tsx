// Shown when WebGL is unavailable. Same typography, a calm CSS-only signal —
// still gorgeous, never broken.
export default function StaticHero() {
  return (
    <div className="static-hero" aria-hidden="true">
      <svg viewBox="0 0 1200 400" preserveAspectRatio="xMidYMid slice" className="static-hero__svg">
        <defs>
          <linearGradient id="sg" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#0d9488" stopOpacity="0" />
            <stop offset="0.5" stopColor="#34d399" stopOpacity="1" />
            <stop offset="1" stopColor="#0d9488" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path
          d="M0 200 H420 l24 -60 l40 130 l24 -70 H1200"
          fill="none"
          stroke="url(#sg)"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </div>
  );
}
