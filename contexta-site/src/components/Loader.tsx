import { useEffect, useState } from "react";

// The loader is part of the show: a calibrating ECG line that resolves, then lifts.
export default function Loader() {
  const [gone, setGone] = useState(false);
  const [lift, setLift] = useState(false);

  useEffect(() => {
    const t1 = setTimeout(() => setLift(true), 1500);
    const t2 = setTimeout(() => setGone(true), 2300);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, []);

  if (gone) return null;

  return (
    <div className={`loader ${lift ? "loader--lift" : ""}`} aria-hidden="true">
      <svg viewBox="0 0 240 60" className="loader__ecg" width="240" height="60">
        <path
          d="M0 30 H70 l10 -22 l16 44 l10 -22 H240"
          fill="none"
          stroke="var(--signal-500)"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="loader__trace"
        />
      </svg>
      <span className="loader__word">Contexta</span>
    </div>
  );
}
