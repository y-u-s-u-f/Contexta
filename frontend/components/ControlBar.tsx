"use client";

import type { ControlBarProps, Mode } from "@/lib/types";
import MicButton from "@/components/MicButton";
import Waveform from "@/components/Waveform";

/**
 * Control bar — the ONLY glass surface (live, in-motion controls, "happening
 * right now"). Lives inside the doctor/bottom region: ALL session control is
 * here (mic, Direct/Refined toggle, phrase-bank), enforced structurally.
 *
 * The mic is the primary action (accent color, from MicButton). The mode toggle
 * and phrase-bank use language-blue (doctor), never the accent — only the mic /
 * confirm own the accent so "tappable-primary" reads instantly.
 */
const MODES: { value: Mode; label: string }[] = [
  { value: "direct", label: "Direct" },
  { value: "refined", label: "Refined" },
];

export default function ControlBar({
  mode,
  onModeChange,
  isRecording = false,
  onMicStart,
  onMicStop,
  onOpenPhraseBank,
  audioLevel = 0,
  onTranscript,
  onMicError,
  onLevel,
}: ControlBarProps & {
  /** STT transcript from the mic (item 4), forwarded from the live screen. */
  onTranscript?: (text: string) => void;
  /** Mic-permission / STT backend errors, for graceful UI. */
  onMicError?: (message: string) => void;
  /** Live input level 0..1 while recording (drives the waveform, item 9). */
  onLevel?: (level: number) => void;
}) {
  return (
    <div className="glass flex items-center gap-3 rounded-2xl p-3">
      <MicButton
        isRecording={isRecording}
        onStart={onMicStart ?? (() => {})}
        onStop={onMicStop ?? (() => {})}
        onTranscript={onTranscript}
        onError={onMicError}
        onLevel={onLevel}
      />

      {/* Live waveform — basic animation (item 9), only meaningful while live. */}
      <Waveform level={audioLevel} active={isRecording} />

      {/* Direct / Refined toggle (segmented). Blue = doctor, not the accent. */}
      <div
        role="group"
        aria-label="Translation mode"
        className="flex shrink-0 overflow-hidden rounded-xl border border-english-border"
      >
        {MODES.map((m) => {
          const selected = mode === m.value;
          return (
            <button
              key={m.value}
              type="button"
              aria-pressed={selected}
              onClick={() => onModeChange(m.value)}
              className={[
                "min-h-[44px] px-4 text-base font-semibold transition-colors",
                "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
                selected
                  ? "bg-english-panel text-english-text"
                  : "bg-transparent text-ink-muted hover:bg-english-panel/60",
              ].join(" ")}
            >
              {m.label}
            </button>
          );
        })}
      </div>

      {/* Phrase bank (doctor-only). Icon button, blue tint. */}
      <button
        type="button"
        onClick={onOpenPhraseBank}
        disabled={!onOpenPhraseBank}
        aria-label="Open phrase bank"
        className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl border border-english-border bg-english-panel text-english-text transition-transform active:scale-95 disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        <span aria-hidden className="text-2xl leading-none">
          ☰
        </span>
      </button>
    </div>
  );
}
