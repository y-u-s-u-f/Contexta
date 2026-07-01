"use client";

import { useEffect, useMemo, useState } from "react";

import { getSession } from "@/lib/api";
import { ApiError } from "@/lib/types";
import type { Session, TranslationRecord, VisitSummaryProps } from "@/lib/types";
import AccuracyBadge from "@/components/AccuracyBadge";

/**
 * Visit summary — end-of-visit recap holding the FULL conversation history.
 *
 * The live screen shows only the current utterance; the whole transcript lives
 * HERE. The recap is presented in the PATIENT's language (French), so the
 * translated line leads each turn and the doctor's English is the secondary,
 * quieter source line.
 *
 * History is (re)fetched via getSession so this screen always reflects the
 * persisted transcript, even if it was rendered with a bare session shell. The
 * `session` prop seeds the initial view. Export downloads a Markdown recap
 * entirely client-side (no live latency, no extra endpoint).
 */

/** Format an ISO timestamp for a clinician; empty string if absent/invalid. */
function formatTime(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** Build the exportable Markdown recap from the session + its turns. */
function buildMarkdown(session: Session): string {
  const lines: string[] = [];
  lines.push(`# Visit summary — session ${session.id}`);
  if (session.specialty) lines.push(`**Visit type:** ${session.specialty}`);
  lines.push(
    `**Languages:** ${session.source_lang.toUpperCase()} → ${session.target_lang.toUpperCase()}`,
  );
  const started = formatTime(session.created_at);
  if (started) lines.push(`**Started:** ${started}`);
  lines.push(`**Turns:** ${session.translations.length}`);
  lines.push("");
  lines.push("---");
  lines.push("");

  session.translations.forEach((t, i) => {
    const when = formatTime(t.created_at);
    lines.push(`## ${i + 1}. ${t.translation}`);
    lines.push("");
    lines.push(`- Original (EN): ${t.original}`);
    lines.push(`- Mode: ${t.mode}`);
    lines.push(
      `- Accuracy: ${t.score}% (${t.status === "ok" ? "passing" : "confirm required"})`,
    );
    if (when) lines.push(`- Time: ${when}`);
    lines.push("");
  });

  return lines.join("\n");
}

/** Trigger a browser download of the Markdown recap. */
function downloadMarkdown(session: Session) {
  const md = buildMarkdown(session);
  const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `visit-summary-session-${session.id}.md`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function TurnCard({ turn, index }: { turn: TranslationRecord; index: number }) {
  const when = formatTime(turn.created_at);
  return (
    <li className="flex flex-col gap-2">
      {/* Patient's language leads (pink) — this recap is FOR the patient. */}
      <article className="panel border-french-border bg-french-panel p-5">
        <span
          aria-hidden="true"
          className="text-sm font-semibold text-french-text/70"
        >
          {index + 1}
        </span>
        <p className="mt-2 text-xl leading-snug text-french-text" lang="fr">
          {turn.translation}
        </p>
      </article>

      {/* Translation-event seam — the accuracy badge belongs HERE, on the event,
          not inside either language bubble (mirrors the live view). */}
      <div className="flex items-center justify-end gap-3 px-2">
        {when ? <time className="text-sm text-ink-muted">{when}</time> : null}
        <AccuracyBadge score={turn.score} status={turn.status} />
      </div>

      {/* Doctor's English is the quieter source line (blue). */}
      <article className="panel ml-6 border-english-border bg-english-panel px-5 py-3">
        <p className="text-base leading-snug text-english-text/90" lang="en">
          {turn.original}
        </p>
      </article>
    </li>
  );
}

export default function VisitSummary({ session, onExport }: VisitSummaryProps) {
  const [data, setData] = useState<Session>(session);
  const [error, setError] = useState<string | null>(null);

  // Always reflect the persisted transcript: refetch on mount / id change. The
  // passed `session` seeds the initial render so there's no empty flash.
  useEffect(() => {
    setData(session);
    let cancelled = false;
    getSession(session.id)
      .then((fresh) => {
        if (!cancelled) {
          setData(fresh);
          setError(null);
        }
      })
      .catch((err) => {
        if (cancelled) return;
        const message =
          err instanceof ApiError
            ? err.detail
            : err instanceof Error
              ? err.message
              : "Could not load the visit history.";
        setError(message);
      });
    return () => {
      cancelled = true;
    };
  }, [session]);

  function handleExport() {
    if (onExport) {
      onExport();
      return;
    }
    downloadMarkdown(data);
  }

  const started = useMemo(() => formatTime(data.created_at), [data.created_at]);
  const turns = data.translations;

  return (
    <section className="mx-auto flex w-full max-w-2xl flex-col gap-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-3xl font-semibold text-ink">Visit summary</h1>
          <p className="text-base text-ink-muted">
            Session {data.id}
            {data.specialty ? ` · ${data.specialty}` : ""} ·{" "}
            {turns.length} {turns.length === 1 ? "turn" : "turns"}
            {started ? ` · ${started}` : ""}
          </p>
        </div>

        {/* Export is the primary action here — the single accent color. */}
        <button
          type="button"
          onClick={handleExport}
          disabled={turns.length === 0}
          className={[
            "min-h-[56px] rounded-2xl bg-accent px-6 text-lg font-semibold text-accent-text",
            "transition hover:bg-accent-hover focus-visible:outline-none",
            "focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2",
            "focus-visible:ring-offset-surface disabled:opacity-60",
          ].join(" ")}
        >
          Export
        </button>
      </header>

      {error ? (
        <p role="alert" className="text-base font-medium text-ink">
          {error}
        </p>
      ) : null}

      {turns.length === 0 ? (
        <p className="text-lg text-ink-muted">
          No conversation yet for this visit.
        </p>
      ) : (
        <ol className="flex flex-col gap-6">
          {turns.map((turn, i) => (
            <TurnCard key={turn.id} turn={turn} index={i} />
          ))}
        </ol>
      )}
    </section>
  );
}
