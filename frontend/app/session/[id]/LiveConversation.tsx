"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";

import DoctorPanel from "@/components/DoctorPanel";
import PatientPanel from "@/components/PatientPanel";
import AccuracyBadge from "@/components/AccuracyBadge";
import PhraseBank from "@/components/PhraseBank";
import HighStakesConfirmationCard from "@/components/HighStakesConfirmationCard";
import { useExpandCollapse } from "@/hooks/useExpandCollapse";
import { getSession, translate } from "@/lib/api";
import { playTts } from "@/lib/audio";
import { ApiError } from "@/lib/types";
import type { Mode, TranslationResult } from "@/lib/types";

/**
 * Live conversation — the split-screen centerpiece, now wired to real state and
 * the backend API.
 *
 * Layout: patient (pink) TOP, doctor (blue) + control bar BOTTOM. The accuracy
 * badge sits on the TRANSLATION EVENT — the seam between the two panels — not on
 * either language bubble.
 *
 * State model (build-order item 1, "current utterance only"):
 *   - `english` is the doctor's editable input (typed, pasted, or from STT).
 *   - `result` is the CURRENT translation event only — French + score + status.
 *     History is NOT shown here; it lives on the visit-summary screen.
 *
 * The <90% gate (non-negotiable rule 7): translate() returns status
 * "confirm_required" when the score is below 90. That result is held in
 * `pending` and NOT promoted to the live `result` until the clinician confirms
 * via HighStakesConfirmationCard. A "ok" (>=90) result promotes immediately and
 * streams with just the badge.
 */
export default function LiveConversation({ sessionId }: { sessionId: number }) {
  const router = useRouter();
  const { patient, doctor, toggle } = useExpandCollapse();

  // Session context (specialty/langs) is loaded for display + to confirm the
  // session exists. History from it is intentionally NOT shown in the live view.
  const [specialty, setSpecialty] = useState<string | null>(null);

  // Doctor input + mode (Refined is the recommended default).
  const [english, setEnglish] = useState("");
  const [mode, setMode] = useState<Mode>("refined");
  const [flipped, setFlipped] = useState(false);

  // The CURRENT translation event (the one shown live). Null before first turn.
  const [result, setResult] = useState<TranslationResult | null>(null);

  // A translation awaiting explicit confirmation (score < 90). While set, the
  // high-stakes card is open and the result has NOT reached the patient panel.
  const [pending, setPending] = useState<TranslationResult | null>(null);

  const [isTranslating, setIsTranslating] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [audioLevel, setAudioLevel] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [phraseBankOpen, setPhraseBankOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Load the session once for context. A missing/unreachable session surfaces
  // as a non-crashing banner rather than throwing.
  useEffect(() => {
    let cancelled = false;
    getSession(sessionId)
      .then((s) => {
        if (!cancelled) setSpecialty(s.specialty);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(describeError(err, "Could not load the session."));
      });
    return () => {
      cancelled = true;
    };
  }, [sessionId]);

  // Route a text/phrase through the shared translate flow. Both typed text and
  // phrase-bank selections go through here so the <90% gate always applies.
  const runTranslate = useCallback(
    async (text: string) => {
      const trimmed = text.trim();
      if (!trimmed || isTranslating) return;
      setError(null);
      setIsTranslating(true);
      try {
        const res = await translate(sessionId, trimmed, mode);
        if (res.status === "confirm_required") {
          // Rule 7: a sub-90 score cannot pass silently. Hold it for explicit
          // confirmation instead of promoting it to the patient panel.
          setPending(res);
        } else {
          setResult(res);
        }
      } catch (err) {
        setError(describeError(err, "Translation failed."));
      } finally {
        setIsTranslating(false);
      }
    },
    [sessionId, mode, isTranslating],
  );

  const handleTranslate = useCallback(() => {
    void runTranslate(english);
  }, [english, runTranslate]);

  // Confirm the held low-score translation: promote it to the live result and
  // clear the input so the next utterance starts clean.
  const handleConfirm = useCallback(() => {
    if (!pending) return;
    setResult(pending);
    setPending(null);
    setEnglish("");
  }, [pending]);

  // Cancel/redo: discard the held translation, keep the English so the doctor
  // can edit and retry. (The turn is still persisted server-side by design.)
  const handleCancel = useCallback(() => {
    setPending(null);
  }, []);

  // STT push-to-talk: MicButton owns the recording lifecycle and hands back the
  // transcript here. We fill the doctor input; the doctor reviews then translates.
  const handleTranscript = useCallback((text: string) => {
    setEnglish(text);
  }, []);

  // TTS playback of the current French line (patient replay + doctor play).
  const handleReplayAudio = useCallback(async () => {
    const french = result?.translation;
    if (!french || isPlaying) return;
    setError(null);
    setIsPlaying(true);
    try {
      await playTts(french);
    } catch (err) {
      setError(describeError(err, "Could not play the audio."));
    } finally {
      setIsPlaying(false);
    }
  }, [result, isPlaying]);

  const handleSelectPhrase = useCallback(
    (phrase: { en: string; fr: string }) => {
      setPhraseBankOpen(false);
      setEnglish(phrase.en);
      void runTranslate(phrase.en);
    },
    [runTranslate],
  );

  return (
    <main
      className="flex h-screen flex-col overflow-hidden"
      data-session-id={sessionId}
    >
      <div
        className="flex min-h-0 transition-[height,flex] duration-300 ease-in-out"
        style={patient.style}
      >
        <PatientPanel
          french={result?.translation ?? null}
          expanded={patient.expanded}
          onToggleExpand={() => toggle("patient")}
          onReplayAudio={result ? () => void handleReplayAudio() : undefined}
          isPlaying={isPlaying}
          flipped={flipped}
        />
      </div>

      {/* Translation event seam — the accuracy badge belongs HERE, on the event,
          not on a language bubble. Also hosts the face-to-face flip toggle and
          the end-of-visit route to the summary. */}
      <div className="flex shrink-0 items-center justify-between gap-3 px-5 py-1">
        <button
          type="button"
          onClick={() => setFlipped((f) => !f)}
          aria-pressed={flipped}
          aria-label="Flip patient panel 180 degrees for face-to-face reading"
          className="min-h-[36px] rounded-full border border-french-border px-3 text-sm font-semibold text-french-text transition-colors hover:bg-french-panel focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          ⟲ Flip for patient
        </button>

        {result ? (
          <AccuracyBadge
            score={result.score}
            status={result.status}
            cacheHit={result.cache_hit}
          />
        ) : null}

        <button
          type="button"
          onClick={() => router.push(`/session/${sessionId}/summary`)}
          className="min-h-[36px] rounded-full border border-surface-muted px-3 text-sm font-semibold text-ink transition-colors hover:bg-surface-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          End visit
        </button>
      </div>

      {/* Backend-unreachable / API errors — non-crashing, never faked as a
          successful translation. */}
      {error ? (
        <p
          role="alert"
          className="mx-5 mb-1 shrink-0 rounded-lg border border-surface-muted bg-surface-muted px-3 py-2 text-sm font-medium text-ink"
        >
          {error}
        </p>
      ) : null}

      <div
        className="flex min-h-0 transition-[height,flex] duration-300 ease-in-out"
        style={doctor.style}
      >
        <DoctorPanel
          english={english}
          onEnglishChange={setEnglish}
          mode={mode}
          onModeChange={setMode}
          onTranslate={handleTranslate}
          onMicStart={() => setIsRecording(true)}
          onMicStop={() => setIsRecording(false)}
          isRecording={isRecording}
          onTranscript={handleTranscript}
          onMicError={(message) => setError(message)}
          onLevel={setAudioLevel}
          audioLevel={audioLevel}
          onOpenPhraseBank={() => setPhraseBankOpen(true)}
          isTranslating={isTranslating}
          expanded={doctor.expanded}
          onToggleExpand={() => toggle("doctor")}
        />
      </div>

      <PhraseBank
        open={phraseBankOpen}
        onClose={() => setPhraseBankOpen(false)}
        onSelect={handleSelectPhrase}
      />

      {/* The <90% gate: while a translation is pending confirmation it is shown
          here (original + translation + back-translation + score) and blocks the
          next utterance until the clinician confirms or redoes it. */}
      {pending ? (
        <HighStakesConfirmationCard
          result={pending}
          onConfirm={handleConfirm}
          onCancel={handleCancel}
        />
      ) : null}
    </main>
  );
}

/** Turn any thrown error into a readable, non-crashing message. */
function describeError(err: unknown, fallback: string): string {
  if (err instanceof ApiError) {
    // A status of 0 means the backend was unreachable (network/egress).
    if (err.status === 0) {
      return "Cannot reach the translation service. Check the backend is running.";
    }
    return err.detail || fallback;
  }
  if (err instanceof Error) return err.message;
  return fallback;
}
