"use client";

import { useCallback, useEffect, useRef } from "react";

import type { MicButtonProps } from "@/lib/types";
import { startRecording, transcribe, type Recording } from "@/lib/audio";

/**
 * Push-to-talk mic (NOT always-on). Primary action, uses the accent color so
 * "tappable" reads instantly.
 *
 * The button OWNS the recording lifecycle: on press it opens the mic and starts
 * recording; on release it stops, POSTs the clip to /stt, and returns the
 * transcript via `onTranscript`. It works both as press-and-hold (pointer down /
 * up) and, for keyboard/touch, tap-to-start / tap-to-stop is handled by the
 * parent driving `isRecording` — the underlying model is a single hold gesture.
 *
 * Props are the scaffold's `MicButtonProps` PLUS optional lifecycle callbacks so
 * the button can report the transcript, live level, and errors WITHOUT changing
 * the shared type (integration still imports `MicButtonProps` unchanged). See the
 * report note.
 */
export type MicButtonExtraProps = {
  /** Called with the STT transcript once a clip is recorded and transcribed. */
  onTranscript?: (text: string) => void;
  /** Called with mic-permission / backend / egress errors, for graceful UI. */
  onError?: (message: string) => void;
  /** Live input level 0..1, sampled while recording (drives the waveform). */
  onLevel?: (level: number) => void;
};

export default function MicButton({
  isRecording,
  onStart,
  onStop,
  disabled,
  onTranscript,
  onError,
  onLevel,
}: MicButtonProps & MicButtonExtraProps) {
  const recordingRef = useRef<Recording | null>(null);
  const rafRef = useRef<number | null>(null);
  // Guard against overlapping start/stop (double pointer events, etc.).
  const busyRef = useRef(false);

  const stopLevelLoop = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const start = useCallback(async () => {
    if (busyRef.current || recordingRef.current || disabled) return;
    busyRef.current = true;
    try {
      const rec = await startRecording();
      recordingRef.current = rec;
      onStart();
      const tick = () => {
        onLevel?.(rec.level());
        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
    } catch (err) {
      onError?.(
        err instanceof Error ? err.message : "Could not start recording.",
      );
    } finally {
      busyRef.current = false;
    }
  }, [disabled, onStart, onError, onLevel]);

  const stop = useCallback(async () => {
    const rec = recordingRef.current;
    if (!rec) return;
    recordingRef.current = null;
    stopLevelLoop();
    onLevel?.(0);
    onStop();
    try {
      const clip = await rec.stop();
      const text = await transcribe(clip);
      if (text.trim()) onTranscript?.(text);
    } catch (err) {
      onError?.(
        err instanceof Error ? err.message : "Transcription failed.",
      );
    }
  }, [onStop, onTranscript, onError, onLevel, stopLevelLoop]);

  // Safety net: if unmounted mid-recording, release the mic.
  useEffect(() => {
    return () => {
      stopLevelLoop();
      recordingRef.current?.stop().catch(() => {});
      recordingRef.current = null;
    };
  }, [stopLevelLoop]);

  return (
    <button
      type="button"
      disabled={disabled}
      // Press-and-hold gesture. onPointerUp/leave/cancel all release so the mic
      // never latches on if the pointer slips off the target.
      onPointerDown={(e) => {
        e.preventDefault();
        void start();
      }}
      onPointerUp={() => void stop()}
      onPointerLeave={() => void stop()}
      onPointerCancel={() => void stop()}
      aria-pressed={isRecording}
      aria-label={isRecording ? "Recording — release to translate" : "Push to talk"}
      className={[
        "flex h-16 w-16 shrink-0 items-center justify-center rounded-full",
        "text-accent-text shadow-lg transition-transform",
        "focus:outline-none focus-visible:ring-4 focus-visible:ring-accent/40",
        "disabled:cursor-not-allowed disabled:opacity-50",
        isRecording ? "scale-110 animate-pulse" : "active:scale-95",
      ].join(" ")}
      style={{ backgroundColor: isRecording ? "var(--accent-hover)" : "var(--accent)" }}
    >
      {/* Filled circle idle -> rounded square "stop" glyph while recording. */}
      <span
        aria-hidden
        className="block bg-current transition-all"
        style={
          isRecording
            ? { width: 18, height: 18, borderRadius: 4 }
            : { width: 22, height: 22, borderRadius: 9999 }
        }
      />
    </button>
  );
}
