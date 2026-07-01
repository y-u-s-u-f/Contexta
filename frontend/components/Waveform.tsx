"use client";

import { useEffect, useRef, useState } from "react";

import type { WaveformProps } from "@/lib/types";

/**
 * Live waveform for the control bar (basic animation, build-order item 9).
 *
 * Purely presentational: it renders a row of bars whose heights track the live
 * input `level` (0..1). That level is sampled upstream from a Web Audio
 * AnalyserNode reading the mic (see lib/audio.ts `Recording.level`), so the bars
 * genuinely react to speech. When `active` but momentarily silent, a small
 * baseline shimmer keeps it visibly "live"; when inactive it flattens.
 *
 * No new colors — bars use the accent (this only appears inside the glass
 * control bar while recording, which is a live in-motion surface).
 */
const BAR_COUNT = 24;

export default function Waveform({ level, active }: WaveformProps) {
  // Rolling history of recent levels so bars scroll like a real meter instead
  // of all moving in lockstep.
  const [bars, setBars] = useState<number[]>(() =>
    new Array<number>(BAR_COUNT).fill(0),
  );
  const rafRef = useRef<number | null>(null);
  const levelRef = useRef(level);
  levelRef.current = level;

  useEffect(() => {
    if (!active) {
      setBars(new Array<number>(BAR_COUNT).fill(0));
      return;
    }
    let phase = 0;
    const tick = () => {
      phase += 0.35;
      setBars((prev) => {
        // Baseline shimmer so the meter reads as live even in brief silences.
        const shimmer = 0.06 + 0.05 * Math.abs(Math.sin(phase));
        const next = Math.max(levelRef.current, shimmer);
        // Shift left, push the newest sample on the right.
        const shifted = prev.slice(1);
        shifted.push(next);
        return shifted;
      });
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    };
  }, [active]);

  return (
    <div
      className="flex h-10 flex-1 items-center justify-center gap-[3px] overflow-hidden"
      role="img"
      aria-label={active ? "Recording audio" : "Microphone idle"}
    >
      {bars.map((v, i) => (
        <span
          key={i}
          className="w-full rounded-full transition-[height,opacity] duration-75"
          style={{
            height: `${Math.max(6, Math.round(v * 100))}%`,
            backgroundColor: "var(--accent)",
            opacity: active ? 0.35 + 0.65 * v : 0.2,
          }}
        />
      ))}
    </div>
  );
}
