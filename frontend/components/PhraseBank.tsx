"use client";

import { useEffect, useRef } from "react";

import type { PhraseBankProps, Phrase } from "@/lib/types";

/**
 * Phrase bank — pre-translated common clinical questions, opened from the control
 * bar. DOCTOR-ONLY, so it is color-encoded blue (English / doctor). These are
 * cached/static content: no live translate call, no latency. Selecting a phrase
 * surfaces it via `onSelect` (the parent pushes it as the current utterance).
 *
 * Presentation: a modal panel over the live screen. The phrase rows are SOLID
 * tinted (bg-english-panel) — they are read, not live controls, so no glass.
 * Accessible: focus-trapped dialog, Escape / backdrop cancels, focus moves in on
 * open and is restored on close.
 */

/** Common clinical questions with their fixed French translations. */
const DEFAULT_PHRASES: Phrase[] = [
  { en: "Any allergies?", fr: "Avez-vous des allergies ?" },
  { en: "Rate your pain 1 to 10.", fr: "Évaluez votre douleur de 1 à 10." },
  { en: "Where does it hurt?", fr: "Où avez-vous mal ?" },
  { en: "When did the symptoms start?", fr: "Quand les symptômes ont-ils commencé ?" },
  {
    en: "Are you taking any medication?",
    fr: "Prenez-vous des médicaments ?",
  },
  { en: "Do you have any chronic conditions?", fr: "Avez-vous des maladies chroniques ?" },
  { en: "Have you had this before?", fr: "Avez-vous déjà eu cela auparavant ?" },
  { en: "Are you pregnant?", fr: "Êtes-vous enceinte ?" },
  { en: "Do you feel short of breath?", fr: "Vous sentez-vous essoufflé(e) ?" },
  { en: "Please take a deep breath.", fr: "Respirez profondément, s'il vous plaît." },
];

export default function PhraseBank({
  phrases = DEFAULT_PHRASES,
  open,
  onClose,
  onSelect,
}: PhraseBankProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  // Move focus into the dialog on open; restore it to the trigger on close.
  useEffect(() => {
    if (!open) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    return () => previouslyFocused?.focus();
  }, [open]);

  // Escape closes; Tab is trapped inside the panel.
  useEffect(() => {
    if (!open) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== "Tab") return;

      const panel = panelRef.current;
      if (!panel) return;
      const focusable = panel.querySelectorAll<HTMLElement>(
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
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-4 sm:items-center"
      onMouseDown={(event) => {
        // Only a click on the backdrop itself closes — not clicks inside the panel.
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="phrasebank-title"
        className="panel flex max-h-[85vh] w-full max-w-lg flex-col border-english-border bg-surface"
      >
        <header className="flex items-start justify-between gap-4 border-b border-english-border px-5 py-4">
          <div>
            <h2 id="phrasebank-title" className="text-xl font-semibold text-english-text">
              Phrase bank
            </h2>
            <p className="mt-1 text-sm text-ink-muted">
              Pre-translated questions — tap to send.
            </p>
          </div>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label="Close phrase bank"
            className="min-h-[44px] min-w-[44px] rounded-xl border border-english-border px-3 text-base font-semibold text-english-text transition-colors hover:bg-english-panel focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            Close
          </button>
        </header>

        <ul className="flex flex-col gap-2 overflow-y-auto p-4">
          {phrases.map((phrase) => (
            <li key={phrase.en}>
              <button
                type="button"
                onClick={() => onSelect(phrase)}
                className="panel w-full border-english-border bg-english-panel px-4 py-3 text-left transition-colors hover:brightness-95 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent dark:hover:brightness-125"
              >
                <span className="block text-lg font-medium text-english-text">
                  {phrase.en}
                </span>
                <span className="mt-1 block text-sm text-french-text/80" lang="fr">
                  {phrase.fr}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
