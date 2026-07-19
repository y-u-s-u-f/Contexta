import { useEffect, useRef } from "react";
import { scroll } from "../lib/scrollStore";

// A hairline ECG trace down the page edge that draws as you read and stamps an
// emerald tick at each section boundary. The page itself gets verified as you scroll.
const TICKS = [0.14, 0.3, 0.46, 0.62, 0.78, 0.93];

export default function EcgProgress() {
  const pathRef = useRef<SVGPathElement>(null);
  const dotRef = useRef<SVGCircleElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const path = pathRef.current;
    if (!path) return;
    const len = path.getTotalLength();
    path.style.strokeDasharray = `${len}`;
    let raf = 0;
    const loop = () => {
      const p = scroll.progress;
      path.style.strokeDashoffset = `${len * (1 - p)}`;
      if (dotRef.current) {
        dotRef.current.setAttribute("cy", `${p * 1000}`);
        dotRef.current.style.opacity = p > 0.01 && p < 0.99 ? "1" : "0";
      }
      if (wrapRef.current) {
        // ink on light sections, porcelain on dark
        wrapRef.current.style.setProperty("--ecg-ink", scroll.light > 0.5 ? "rgba(14,27,26,0.5)" : "rgba(238,242,240,0.45)");
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);

  return (
    <div className="ecg-progress" ref={wrapRef} aria-hidden="true">
      <svg viewBox="0 0 8 1000" preserveAspectRatio="none" width="8" height="100%">
        <path
          d="M4 0 V1000"
          fill="none"
          stroke="var(--ecg-ink, rgba(238,242,240,0.35))"
          strokeWidth="1"
          opacity="0.4"
        />
        <path
          ref={pathRef}
          d="M4 0 V1000"
          fill="none"
          stroke="var(--signal-500)"
          strokeWidth="1.5"
        />
        {TICKS.map((t) => (
          <rect key={t} x="1" y={t * 1000} width="6" height="2" fill="var(--signal-400)" />
        ))}
        <circle ref={dotRef} cx="4" cy="0" r="2.4" fill="var(--signal-glow)" style={{ opacity: 0 }} />
      </svg>
    </div>
  );
}
