"use client";

import type { PatientPanelProps } from "@/lib/types";

/**
 * Patient panel — TOP, PINK, solid tinted (NOT glass), for reading.
 *
 * Shows the CURRENT translated French line, large. Minimal controls ONLY:
 * replay-audio + expand. The patient never operates the session — no mic, no
 * mode toggle, no phrase bank here (structural enforcement of "doctor controls
 * everything").
 *
 * Item 8: `flipped` rotates the READABLE CONTENT 180° so a clinician can turn
 * the tablet across the table and the patient reads it upright. The controls
 * stay put (they belong to the shared device, not the flipped view).
 */
export default function PatientPanel({
  french,
  expanded,
  onToggleExpand,
  onReplayAudio,
  flipped = false,
  isPlaying = false,
}: PatientPanelProps) {
  return (
    <section
      aria-label="Patient — French"
      className="panel relative m-3 min-h-0 overflow-hidden border-french-border bg-french-panel text-french-text"
    >
      {/* Minimal controls: replay-audio + expand. Fixed to the corner so they
          stay reachable regardless of the 180° content flip. */}
      <div className="absolute right-3 top-3 z-10 flex items-center gap-2">
        <button
          type="button"
          onClick={onReplayAudio}
          disabled={!onReplayAudio || !french}
          aria-label="Replay French audio"
          aria-pressed={isPlaying}
          className="flex h-11 w-11 items-center justify-center rounded-full border border-french-border bg-french-panel text-french-text transition-transform active:scale-95 disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          <span aria-hidden className="text-lg leading-none">
            {isPlaying ? "❚❚" : "▶"}
          </span>
        </button>
        <button
          type="button"
          onClick={onToggleExpand}
          aria-label={expanded ? "Collapse patient panel" : "Expand patient panel"}
          aria-pressed={expanded}
          className="flex h-11 w-11 items-center justify-center rounded-full border border-french-border bg-french-panel text-french-text transition-transform active:scale-95 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          <span aria-hidden className="text-lg leading-none">
            {expanded ? "▾" : "▴"}
          </span>
        </button>
      </div>

      {/* Readable content — this is what the 180° flip rotates. */}
      <div
        className="flex h-full items-center justify-center p-6 pt-16 transition-transform duration-300"
        style={flipped ? { transform: "rotate(180deg)" } : undefined}
      >
        <p lang="fr" className="text-center text-4xl font-medium leading-snug">
          {french ?? "…"}
        </p>
      </div>
    </section>
  );
}
