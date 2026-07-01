"use client";

import { useEffect, useRef } from "react";

import type { HighStakesConfirmationCardProps } from "@/lib/types";
import AccuracyBadge from "./AccuracyBadge";

/**
 * High-stakes confirmation card — shown when a translation returns
 * status "confirm_required" (score < 90). Something is inherently wrong, so it
 * cannot pass silently: the clinician sees the full scoring chain and must
 * explicitly confirm before continuing.
 *
 * MATERIAL BREAK: plain solid surface (`.stakes-card`), NOT glass, NOT tinted.
 * The material change signals "this one matters more" before any text is read.
 * The two READ rows keep the language tints (blue = English, pink = French) so
 * the clinician can still tell the languages apart, but the card itself is
 * neutral white/dark-gray.
 *
 * Accessible: a focus-trapped modal dialog. Escape / backdrop cancels, focus is
 * moved in on open and restored on close.
 */
export default function HighStakesConfirmationCard({
  result,
  onConfirm,
  onCancel,
}: HighStakesConfirmationCardProps) {
  const cardRef = useRef<HTMLDivElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);

  // Move focus into the dialog on open; restore it to the trigger on unmount.
  useEffect(() => {
    const previouslyFocused = document.activeElement as HTMLElement | null;
    confirmRef.current?.focus();
    return () => previouslyFocused?.focus();
  }, []);

  // Escape cancels; Tab is trapped inside the card.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        onCancel();
        return;
      }
      if (event.key !== "Tab") return;

      const card = cardRef.current;
      if (!card) return;
      const focusable = card.querySelectorAll<HTMLElement>(
        'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
      );
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];

      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onCancel]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onMouseDown={(event) => {
        // Only a click on the backdrop itself cancels — not clicks inside the card.
        if (event.target === event.currentTarget) onCancel();
      }}
    >
      <div
        ref={cardRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="stakes-title"
        aria-describedby="stakes-desc"
        className="stakes-card w-full max-w-lg p-6"
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="stakes-title" className="text-xl font-semibold text-ink">
              Confirm before continuing
            </h2>
            <p id="stakes-desc" className="mt-1 text-sm text-ink-muted">
              This translation scored below 90%. Check the meaning matches before
              it reaches the patient.
            </p>
          </div>
          <AccuracyBadge score={result.score} status={result.status} cacheHit={result.cache_hit} />
        </div>

        <dl className="mt-6 space-y-4">
          {/* Original English — doctor / blue. */}
          <div className="panel border-english-border bg-english-panel px-4 py-3">
            <dt className="text-xs font-semibold uppercase tracking-wide text-english-text/70">
              Original (English)
            </dt>
            <dd className="mt-1 text-lg text-english-text">{result.original}</dd>
          </div>

          {/* French translation — patient / pink. */}
          <div className="panel border-french-border bg-french-panel px-4 py-3">
            <dt className="text-xs font-semibold uppercase tracking-wide text-french-text/70">
              Translation (French)
            </dt>
            <dd className="mt-1 text-lg text-french-text">{result.translation}</dd>
          </div>

          {/* Back-translation English — the evidence for the score. */}
          <div className="panel border-english-border bg-english-panel px-4 py-3">
            <dt className="text-xs font-semibold uppercase tracking-wide text-english-text/70">
              Back-translation (English)
            </dt>
            <dd className="mt-1 text-lg text-english-text">{result.back_translation}</dd>
          </div>
        </dl>

        {result.reason && (
          <p className="mt-4 text-sm text-ink-muted">
            <span className="font-semibold text-ink">Why: </span>
            {result.reason}
          </p>
        )}

        <div className="mt-6 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          <button
            type="button"
            onClick={onCancel}
            className="min-h-[52px] rounded-xl border border-surface-muted px-6 text-base font-semibold text-ink transition-colors hover:bg-surface-muted"
          >
            Cancel &amp; redo
          </button>
          <button
            ref={confirmRef}
            type="button"
            onClick={onConfirm}
            className="min-h-[52px] rounded-xl bg-accent px-6 text-base font-semibold text-accent-text transition-colors hover:bg-accent-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            Confirm &amp; continue
          </button>
        </div>
      </div>
    </div>
  );
}
