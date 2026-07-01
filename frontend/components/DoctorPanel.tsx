"use client";

import type { DoctorPanelProps } from "@/lib/types";
import ControlBar from "@/components/ControlBar";

/**
 * Doctor panel — BOTTOM, BLUE, solid tinted (NOT glass), for reading + control.
 *
 * Shows the CURRENT English utterance (typed or transcribed) and hosts the
 * control bar. ALL session control lives here (structural enforcement): the mic,
 * Direct/Refined toggle, phrase-bank, and translate action are all in this
 * bottom region, never in the patient panel.
 *
 * The English line is an editable field so the doctor can type/paste (item 1,
 * text-translate flow) or correct a transcript before sending.
 */
export default function DoctorPanel({
  english,
  onEnglishChange,
  mode,
  onModeChange,
  onTranslate,
  onMicStart,
  onMicStop,
  isRecording = false,
  onOpenPhraseBank,
  isTranslating = false,
  expanded,
  onToggleExpand,
  audioLevel,
  onTranscript,
  onMicError,
  onLevel,
}: DoctorPanelProps & {
  audioLevel?: number;
  /** STT transcript from the mic, routed up to the live screen (item 4). */
  onTranscript?: (text: string) => void;
  /** Mic-permission / STT backend errors, for graceful UI. */
  onMicError?: (message: string) => void;
  /** Live input level 0..1 while recording (drives the waveform, item 9). */
  onLevel?: (level: number) => void;
}) {
  return (
    <section
      aria-label="Doctor — English"
      className="panel relative m-3 flex min-h-0 flex-col overflow-hidden border-english-border bg-english-panel text-english-text"
    >
      <div className="flex items-start justify-between gap-3 p-4 pb-0">
        <span className="text-sm font-semibold uppercase tracking-wide text-english-text/70">
          English
        </span>
        <button
          type="button"
          onClick={onToggleExpand}
          aria-label={expanded ? "Collapse doctor panel" : "Expand doctor panel"}
          aria-pressed={expanded}
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-english-border bg-english-panel text-english-text transition-transform active:scale-95 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          <span aria-hidden className="text-lg leading-none">
            {expanded ? "▴" : "▾"}
          </span>
        </button>
      </div>

      {/* Editable current English line. */}
      <textarea
        value={english}
        onChange={(e) => onEnglishChange(e.target.value)}
        placeholder="Type or speak in English…"
        aria-label="Current English utterance"
        className="min-h-0 flex-1 resize-none bg-transparent px-4 py-3 text-2xl leading-snug text-english-text placeholder:text-english-text/40 focus:outline-none"
      />

      {/* Control bar (the ONLY glass surface) + translate action, doctor-only. */}
      <div className="flex items-center gap-3 p-3 pt-0">
        <ControlBar
          mode={mode}
          onModeChange={onModeChange}
          isRecording={isRecording}
          onMicStart={onMicStart}
          onMicStop={onMicStop}
          onOpenPhraseBank={onOpenPhraseBank}
          audioLevel={audioLevel}
          onTranscript={onTranscript}
          onMicError={onMicError}
          onLevel={onLevel}
        />
        <button
          type="button"
          onClick={onTranslate}
          disabled={isTranslating || !english.trim()}
          className="min-h-[56px] shrink-0 rounded-2xl px-6 text-lg font-semibold text-accent-text shadow-lg transition-transform active:scale-95 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          style={{ backgroundColor: "var(--accent)" }}
        >
          {isTranslating ? "Translating…" : "Translate"}
        </button>
      </div>
    </section>
  );
}
