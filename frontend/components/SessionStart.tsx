"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

import { createSession } from "@/lib/api";
import { ApiError } from "@/lib/types";
import type { SessionStartProps, VisitType } from "@/lib/types";

/**
 * Session start — the doctor picks the PATIENT language (French default; English =
 * doctor is fixed) and the visit type/specialty, then starts the visit.
 *
 * By default this creates the session (POST /sessions with source "en", target
 * the chosen patient language) and routes to /session/{id}. If `onStart` is
 * provided the parent takes over session creation/navigation instead.
 */

/** Patient languages offered. French is the MVP default; English is the doctor. */
const PATIENT_LANGUAGES: { value: string; label: string }[] = [
  { value: "fr", label: "French" },
];

/** Common clinical visit types. `value` is sent as `specialty` to POST /sessions. */
const DEFAULT_VISIT_TYPES: VisitType[] = [
  { value: "general", label: "General consultation" },
  { value: "emergency", label: "Emergency" },
  { value: "cardiology", label: "Cardiology" },
  { value: "pediatrics", label: "Pediatrics" },
  { value: "obstetrics", label: "Obstetrics & gynecology" },
  { value: "orthopedics", label: "Orthopedics" },
  { value: "dermatology", label: "Dermatology" },
  { value: "mental-health", label: "Mental health" },
];

export default function SessionStart({
  visitTypes = DEFAULT_VISIT_TYPES,
  onStart,
}: SessionStartProps) {
  const router = useRouter();
  const [targetLang, setTargetLang] = useState<string>(
    PATIENT_LANGUAGES[0]?.value ?? "fr",
  );
  const [specialty, setSpecialty] = useState<string>(
    visitTypes[0]?.value ?? "",
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleStart() {
    if (busy) return;
    setError(null);
    setBusy(true);
    const params = { targetLang, specialty: specialty || null };
    try {
      if (onStart) {
        await onStart(params);
        return;
      }
      const session = await createSession({
        sourceLang: "en",
        targetLang,
        specialty: specialty || null,
      });
      router.push(`/session/${session.id}`);
    } catch (err) {
      const message =
        err instanceof ApiError
          ? err.detail
          : err instanceof Error
            ? err.message
            : "Could not start the session.";
      setError(message);
      setBusy(false);
    }
  }

  const singleLanguage = PATIENT_LANGUAGES.length <= 1;

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-xl flex-col justify-center gap-8 p-6">
      <header className="flex flex-col gap-2">
        <h1 className="text-3xl font-semibold text-ink">Contexta Health</h1>
        <p className="text-lg text-ink-muted">
          Live medical translation. Set up the visit to begin.
        </p>
      </header>

      <form
        className="flex flex-col gap-8"
        onSubmit={(e) => {
          e.preventDefault();
          void handleStart();
        }}
      >
        {/* Patient language — color-encoded pink (French / patient side). */}
        <fieldset className="flex flex-col gap-3">
          <legend className="mb-1 text-sm font-medium uppercase tracking-wide text-ink-muted">
            Patient language
          </legend>
          <div className="flex flex-wrap gap-3" role="radiogroup" aria-label="Patient language">
            {PATIENT_LANGUAGES.map((lang) => {
              const selected = targetLang === lang.value;
              return (
                <button
                  key={lang.value}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  disabled={singleLanguage || busy}
                  onClick={() => setTargetLang(lang.value)}
                  className={[
                    "panel min-h-[64px] flex-1 px-6 py-4 text-lg font-medium transition",
                    "bg-french-panel text-french-text",
                    selected
                      ? "border-2 border-french-border ring-2 ring-french-border"
                      : "border-french-border opacity-80 hover:opacity-100",
                    singleLanguage ? "cursor-default" : "",
                  ].join(" ")}
                >
                  {lang.label}
                </button>
              );
            })}
          </div>
          <p className="text-sm text-ink-muted">
            The doctor speaks English; the patient speaks{" "}
            {PATIENT_LANGUAGES.find((l) => l.value === targetLang)?.label ??
              "their language"}
            .
          </p>
        </fieldset>

        {/* Visit type / specialty — primes the medical context of translation. */}
        <fieldset className="flex flex-col gap-3">
          <label
            htmlFor="visit-type"
            className="mb-1 text-sm font-medium uppercase tracking-wide text-ink-muted"
          >
            Visit type
          </label>
          <select
            id="visit-type"
            value={specialty}
            disabled={busy}
            onChange={(e) => setSpecialty(e.target.value)}
            className={[
              "panel min-h-[64px] w-full border-english-border bg-english-panel px-5 text-lg",
              "text-english-text outline-none focus-visible:ring-2 focus-visible:ring-accent",
            ].join(" ")}
          >
            {visitTypes.map((v) => (
              <option key={v.value} value={v.value}>
                {v.label}
              </option>
            ))}
          </select>
        </fieldset>

        {error ? (
          <p role="alert" className="text-base font-medium text-ink">
            {error}
          </p>
        ) : null}

        {/* Primary action — the single accent color. */}
        <button
          type="submit"
          disabled={busy}
          className={[
            "min-h-[64px] w-full rounded-2xl bg-accent px-6 text-xl font-semibold text-accent-text",
            "transition hover:bg-accent-hover focus-visible:outline-none",
            "focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2",
            "focus-visible:ring-offset-surface disabled:opacity-60",
          ].join(" ")}
        >
          {busy ? "Starting…" : "Start visit"}
        </button>
      </form>
    </main>
  );
}
