import { useEffect, useId, useRef, useState } from 'react'
import type { MouseEvent as ReactMouseEvent, ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { Lang } from '../lib/types'
import type { HandoutItem, VisitSummary as VisitSummaryData } from '../lib/handout'
import {
  canPrint,
  defaultSelection,
  formatGeneratedAt,
  groupByCategory,
  patientPlainText,
} from '../lib/handout'
import { dirOf, langName, langNative } from '../lib/languages'
import { labelForSpecialty } from '../lib/specialties'
import AccuracyBadge from './AccuracyBadge'

interface Props {
  /** Null while loading or after a failure. */
  summary: VisitSummaryData | null
  loading: boolean
  error: string | null
  /** Canonical specialty value (SPECIALTIES[].value); shown on the sheet header. */
  specialty?: string
  /** The patient's language, so the loading copy can name it before any data exists. */
  patientLang?: Lang
  /** Re-issues the request after an error. */
  onRetry: () => void
  /** Aborts the in-flight request. Called by the Cancel control and by Escape while loading. */
  onCancel: () => void
  onClose: () => void
}

// The dialog is portalled to <body> because the print stylesheet hides #root wholesale
// (see the @media print block in index.css). Rendering inside #root prints a blank page.
// This is load-bearing, not a styling preference.

// Exactly the wording MessageBubble uses for the same states, so a clinician reads one
// vocabulary across the app: a borderline pass is amber, a clean pass emerald.
function verificationLabel(item: HandoutItem): { text: string; sub: string; cls: string } {
  if (item.translation === null) {
    return {
      text: 'Not translated',
      sub: 'this line failed to translate — it cannot be given to the patient',
      cls: 'text-rose-600 dark:text-rose-400',
    }
  }
  if (!item.verified) {
    return {
      text: 'Not verified',
      sub: 'meaning was not proven to survive — review before including',
      cls: 'text-amber-700 dark:text-amber-400',
    }
  }
  return {
    text: 'Meaning cross-checked',
    sub: 'independent back-translation',
    cls: item.score !== null && item.score >= 95 ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400',
  }
}

export default function VisitSummary({ summary, loading, error, specialty, patientLang, onRetry, onCancel, onClose }: Props) {
  const titleId = useId()
  const cardRef = useRef<HTMLDivElement>(null)
  // Ids the clinician has approved for printing. Unchecked items stay on screen (so they
  // can be reinstated) but carry .handout-no-print, which the print stylesheet removes.
  const [selected, setSelected] = useState<Set<string>>(() => new Set())
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set())
  const [copied, setCopied] = useState(false)
  const [elapsed, setElapsed] = useState(0)

  const phase = loading ? 'loading' : error ? 'error' : summary ? 'ready' : 'empty'

  // Unverified lines default to UNCHECKED: an item whose meaning was never proven must not
  // print looking exactly like one that was. The clinician can still opt it in explicitly.
  useEffect(() => {
    if (summary) setSelected(defaultSelection(summary.items))
  }, [summary])

  // Declared BEFORE the focus effect on purpose: effects run in declaration order, so this
  // captures the trigger the clinician came from rather than the dialog we are about to focus.
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    return () => previous?.focus?.()
  }, [])

  // Focus moves into the dialog on open and again when the card element is swapped out
  // (loading card → sheet), which would otherwise drop focus back to <body>.
  useEffect(() => {
    cardRef.current?.focus()
  }, [phase])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (loading) onCancel()
      else onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [loading, onCancel, onClose])

  // Honest elapsed counter rather than a fake progress bar: the endpoint is a single
  // blocking POST with no progress events, so anything finer would be invented.
  useEffect(() => {
    if (!loading) return
    setElapsed(0)
    const started = Date.now()
    const timer = window.setInterval(() => setElapsed(Math.round((Date.now() - started) / 1000)), 1000)
    return () => window.clearInterval(timer)
  }, [loading])

  useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(false), 2000)
    return () => window.clearTimeout(timer)
  }, [copied])

  const toggleSelected = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  const toggleExpanded = (id: string) =>
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  const copyPatientText = async () => {
    if (!summary) return
    try {
      await navigator.clipboard.writeText(patientPlainText(summary, selected))
      setCopied(true)
    } catch {
      /* clipboard blocked (insecure context / permission) — the Print path still works */
    }
  }

  const overlayClick = (e: ReactMouseEvent<HTMLDivElement>) => {
    // Only a click on the scrim itself dismisses; clicks inside the card bubble up here too.
    if (e.target !== e.currentTarget) return
    if (loading) onCancel()
    else onClose()
  }

  const cardShell =
    'relative mx-auto w-full max-w-3xl rounded-2xl bg-white shadow-2xl shadow-slate-900/20 ring-1 ring-slate-900/5 outline-none dark:bg-slate-900 dark:ring-white/10'

  let body: ReactNode = null

  if (phase === 'loading') {
    body = (
      <div
        ref={cardRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label="Generating visit summary"
        aria-busy
        className={`${cardShell} p-7 sm:p-8`}
      >
        <div className="flex items-center gap-3">
          <svg viewBox="0 0 24 24" className="h-5 w-5 shrink-0 animate-spin text-teal-700 dark:text-teal-400" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" aria-hidden>
            <path d="M21 12a9 9 0 1 1-6.2-8.56" />
          </svg>
          <h2 className="font-brand text-[20px] font-semibold tracking-tight text-ink">Building the visit summary</h2>
        </div>
        <p className="mt-3 text-[13.5px] leading-relaxed text-slate-600 dark:text-slate-300">
          Every take-home instruction is pulled from what you actually said, then put through the same three-model
          chain as your spoken turns — translated, back-translated blind by a second model, and scored for meaning
          survival by a third. That is a dozen round trips, not one.
        </p>
        <ol className="mt-4 space-y-2 text-[12.5px] text-slate-500 dark:text-slate-400">
          {[
            'Extracting instructions, each tied to a verbatim quote from your speech',
            patientLang
              ? `Translating each line into ${langNative(patientLang)}`
              : "Translating each line into the patient's language",
            'Back-translating blind and scoring meaning survival, four lines at a time',
          ].map((step, i) => (
            <li key={i} className="flex gap-2.5">
              <span className="mt-px flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-full bg-teal-50 text-[10px] font-bold text-teal-700 ring-1 ring-teal-600/20 dark:bg-teal-500/10 dark:text-teal-400 dark:ring-teal-400/20">
                {i + 1}
              </span>
              {step}
            </li>
          ))}
        </ol>
        <div className="mt-5 flex items-center gap-3">
          <p role="status" aria-live="polite" className="mr-auto text-[12px] text-slate-500 dark:text-slate-400">
            {elapsed}s elapsed · usually 15-25 seconds
          </p>
          <button
            type="button"
            onClick={onCancel}
            className="rounded-full px-4 py-2 text-[13px] font-semibold text-slate-600 ring-1 ring-slate-900/10 transition hover:bg-slate-900/5 hover:text-ink dark:text-slate-300 dark:ring-white/10 dark:hover:bg-white/5"
          >
            Cancel
          </button>
        </div>
      </div>
    )
  } else if (phase === 'error') {
    body = (
      <div
        ref={cardRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label="Visit summary failed"
        className={`${cardShell} p-7 sm:p-8`}
      >
        <h2 className="font-brand text-[20px] font-semibold tracking-tight text-ink">Couldn&apos;t build the summary</h2>
        <p role="alert" className="mt-2.5 rounded-xl bg-rose-50 px-3.5 py-2.5 text-[13px] leading-relaxed text-rose-700 ring-1 ring-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:ring-rose-500/30">
          {error}
        </p>
        <p className="mt-3 text-[12.5px] leading-relaxed text-slate-500 dark:text-slate-400">
          Nothing was printed and nothing was changed in the conversation. You can try again — the summary is rebuilt
          from the transcript each time.
        </p>
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-full px-4 py-2 text-[13px] font-semibold text-slate-600 ring-1 ring-slate-900/10 transition hover:bg-slate-900/5 hover:text-ink dark:text-slate-300 dark:ring-white/10 dark:hover:bg-white/5"
          >
            Close
          </button>
          <button
            type="button"
            onClick={onRetry}
            className="rounded-full bg-teal-700 px-4 py-2 text-[13px] font-semibold text-white shadow-md shadow-teal-700/25 transition hover:bg-teal-800"
          >
            Try again
          </button>
        </div>
      </div>
    )
  } else if (phase === 'ready' && summary) {
    const groups = groupByCategory(summary.items)
    // Counts what will actually reach paper, so the toolbar can't promise a line that
    // canPrint() will withhold.
    const selectedCount = summary.items.filter((i) => selected.has(i.id) && canPrint(i)).length
    const unverifiedCount = summary.items.filter((i) => !i.verified || i.translation === null).length
    // One sentence per drop reason. A clinician told "couldn't be traced to something you
    // said" about a line that was actually a medication-scope drop has been told something
    // false — and the medication case is the one they would want to look at. When the server
    // predates droppedDetail, we fall back to the blended `dropped` total below.
    const detail = summary.droppedDetail
    const droppedReasons: { key: string; count: number; because: string }[] = []
    if (detail) {
      if (detail.untraceable > 0) {
        droppedReasons.push({
          key: 'untraceable',
          count: detail.untraceable,
          because: "couldn't be traced back to something you actually said",
        })
      }
      if (detail.medication > 0) {
        droppedReasons.push({
          key: 'medication',
          count: detail.medication,
          because: "named a medication you didn't mention in that part of the visit",
        })
      }
      // Guard against the counts not summing to the total: report the remainder plainly
      // rather than silently attributing it to whichever reason happens to be listed.
      const remainder = summary.dropped - detail.untraceable - detail.medication
      if (droppedReasons.length > 0 && remainder > 0) {
        droppedReasons.push({ key: 'other', count: remainder, because: 'failed another safety check' })
      }
    }

    // Illustrative examples, not a count — see droppedQuotes in handout.ts.
    const quotes = summary.droppedQuotes ?? []

    const patientDir = dirOf(summary.patientLang)
    const clinicianDir = dirOf(summary.clinicianLang)
    const specialtyLabel = specialty ? labelForSpecialty(specialty) : null

    body = (
      <div
        ref={cardRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={`handout-sheet ${cardShell}`}
      >
        {/* Review toolbar — never printed. */}
        <div className="handout-no-print sticky top-0 z-10 flex flex-wrap items-center gap-2 rounded-t-2xl border-b border-slate-900/5 bg-white/90 px-5 py-3 backdrop-blur-xl dark:border-white/10 dark:bg-slate-900/90">
          <div className="mr-auto leading-tight">
            <p className="text-[13px] font-bold text-ink">Review before printing</p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {selectedCount} of {summary.items.length} {summary.items.length === 1 ? 'instruction' : 'instructions'} will print
            </p>
          </div>
          <button
            type="button"
            onClick={copyPatientText}
            disabled={selectedCount === 0}
            className="rounded-full px-3.5 py-2 text-[12.5px] font-semibold text-slate-600 ring-1 ring-slate-900/10 transition hover:bg-slate-900/5 hover:text-ink disabled:cursor-not-allowed disabled:opacity-40 dark:text-slate-300 dark:ring-white/10 dark:hover:bg-white/5"
          >
            {copied ? 'Copied' : `Copy ${langNative(summary.patientLang)}`}
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            disabled={selectedCount === 0}
            className="flex items-center gap-1.5 rounded-full bg-teal-700 px-4 py-2 text-[12.5px] font-semibold text-white shadow-md shadow-teal-700/25 transition hover:bg-teal-800 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M6 9V3h12v6M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
              <path d="M6 14h12v7H6z" />
            </svg>
            Print
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close visit summary"
            className="flex h-8 w-8 items-center justify-center rounded-full text-slate-400 transition hover:bg-slate-900/5 hover:text-slate-600 dark:hover:bg-white/10 dark:hover:text-slate-300"
          >
            <svg viewBox="0 0 24 24" className="h-4.5 w-4.5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className="px-5 pb-6 sm:px-8">
          {/* Clinician-only notices. `dropped` is surfaced verbatim rather than swallowed:
              a sheet that quietly shrank would be worse than the fabrication it prevents. */}
          {(summary.dropped > 0 || unverifiedCount > 0) && (
            <div className="handout-no-print mt-4 space-y-2">
              {summary.dropped > 0 && (
                <div className="flex gap-2 rounded-xl bg-amber-50/80 px-3.5 py-2.5 text-[12px] leading-relaxed text-amber-900 ring-1 ring-amber-200/70 dark:bg-amber-500/10 dark:text-amber-200 dark:ring-amber-500/25">
                  <svg viewBox="0 0 24 24" className="mt-px h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                    <path d="M12 9v4m0 4h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" />
                  </svg>
                  <div className="space-y-1">
                    {droppedReasons.length > 0 ? (
                      droppedReasons.map((reason) => (
                        <div key={reason.key}>
                          <p>
                            <strong className="font-semibold">
                              {reason.count} {reason.count === 1 ? 'line was' : 'lines were'} discarded
                            </strong>{' '}
                            because {reason.count === 1 ? 'it' : 'they'} {reason.because}.
                          </p>
                          {/* Verbatim quotes exist for MEDICATION-scope drops only. Never render
                              quotes for untraceable drops, even if a future response carries them:
                              that text failed the substring guard precisely because it may be
                              fabricated, and showing it would attribute invented words to the
                              clinician's own mouth. */}
                          {reason.key === 'medication' && quotes.length > 0 && (
                            <div className="mt-1.5 border-s-2 border-amber-300/70 ps-2.5 dark:border-amber-500/40">
                              <p className="text-[10.5px] font-semibold tracking-wide text-amber-800/90 dark:text-amber-200/80">
                                You said this, but it isn&apos;t on the sheet:
                              </p>
                              <ul className="mt-0.5 space-y-0.5">
                                {quotes.map((quote, i) => (
                                  <li
                                    key={i}
                                    className="text-amber-900/90 italic dark:text-amber-100/85"
                                    lang={summary.clinicianLang}
                                    dir={clinicianDir}
                                  >
                                    “{quote}”
                                  </li>
                                ))}
                              </ul>
                              {/* The array is capped at 4 and deduped, so it can be shorter than
                                  the count — never imply it is the complete list. */}
                              {quotes.length < reason.count && (
                                <p className="mt-0.5 text-[10.5px] text-amber-800/80 dark:text-amber-200/70">
                                  Showing {quotes.length} of {reason.count}.
                                </p>
                              )}
                            </div>
                          )}
                        </div>
                      ))
                    ) : (
                      <p>
                        <strong className="font-semibold">
                          {summary.dropped} {summary.dropped === 1 ? 'line was' : 'lines were'} discarded
                        </strong>{' '}
                        because {summary.dropped === 1 ? 'it' : 'they'} couldn&apos;t be traced back to something you
                        actually said.
                      </p>
                    )}
                    <p className="text-amber-900/80 dark:text-amber-200/80">
                      If an instruction you gave is missing below, say it again in the conversation and regenerate.
                    </p>
                  </div>
                </div>
              )}
              {unverifiedCount > 0 && (
                <p className="flex gap-2 rounded-xl bg-slate-50 px-3.5 py-2.5 text-[12px] leading-relaxed text-slate-600 ring-1 ring-slate-900/5 dark:bg-slate-800/70 dark:text-slate-300 dark:ring-white/10">
                  <svg viewBox="0 0 24 24" className="mt-px h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                    <rect x="5" y="11" width="14" height="10" rx="2" />
                    <path d="M8 11V7a4 4 0 0 1 8 0v4" />
                  </svg>
                  <span>
                    {unverifiedCount} {unverifiedCount === 1 ? 'line has' : 'lines have'} not been proven to keep{' '}
                    {unverifiedCount === 1 ? 'its' : 'their'} meaning. {unverifiedCount === 1 ? 'It is' : 'They are'}{' '}
                    left out of the printout — open the details and include{' '}
                    {unverifiedCount === 1 ? 'it' : 'them'} only if you can vouch for the wording.
                  </span>
                </p>
              )}
            </div>
          )}

          {/* Printed header. Deliberately carries NO patient identifier — the product keeps
              PHI out of printed and stored metadata, so there is no name or health-card field. */}
          <header className="mt-5 border-b border-slate-900/10 pb-4 dark:border-white/10">
            <h1 id={titleId} className="font-brand text-[24px] font-semibold tracking-tight text-ink">
              Your visit instructions
            </h1>
            <p className="mt-1 text-[12.5px] text-slate-500 dark:text-slate-400">
              {specialtyLabel ? `${specialtyLabel} · ` : ''}
              {formatGeneratedAt(summary.generatedAt)} · {langName(summary.clinicianLang)} →{' '}
              <span lang={summary.patientLang} dir={patientDir}>
                {langNative(summary.patientLang)}
              </span>{' '}
              ({langName(summary.patientLang)})
            </p>
          </header>

          {summary.items.length === 0 ? (
            <p className="mt-6 text-[13px] leading-relaxed text-slate-500 dark:text-slate-400">
              No take-home instructions could be traced to this consultation. Nothing is printed rather than guessing —
              give the instructions aloud and generate the summary again.
            </p>
          ) : (
            groups.map((group) => {
              const anySelected = group.items.some((i) => selected.has(i.id) && canPrint(i))
              return (
                <section
                  key={group.category}
                  // A section with nothing selected must not print a bare heading.
                  className={`handout-section mt-6 ${anySelected ? '' : 'handout-no-print'}`}
                >
                  <h2
                    className={`text-[11px] font-bold tracking-[0.14em] uppercase ${
                      group.meta.emphasis ? 'text-teal-800 dark:text-teal-300' : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {group.meta.label}
                  </h2>
                  <ul className="mt-2.5 space-y-3">
                    {group.items.map((item) => {
                      const printable = canPrint(item)
                      // A line with no translation can never print, whatever the checkbox says:
                      // there would be nothing on it for the patient to read. `verified === false`
                      // is the softer case — reviewable, and the clinician may opt in.
                      const isSelected = selected.has(item.id) && printable
                      const isOpen = expanded.has(item.id)
                      const status = verificationLabel(item)
                      const unproven = !item.verified || !printable
                      return (
                        <li
                          key={item.id}
                          // The whole item carries .handout-no-print when it is not selected:
                          // it stays visible and re-checkable on screen, and disappears from
                          // the printed page. Print CSS cannot see React state, so exclusion
                          // has to be expressed with a class the stylesheet already knows.
                          className={`handout-item rounded-xl px-3.5 py-3 ring-1 ${
                            unproven
                              ? 'bg-amber-50/40 ring-amber-300/60 dark:bg-amber-500/5 dark:ring-amber-500/25'
                              : 'ring-slate-900/5 dark:ring-white/10'
                          } ${isSelected ? '' : 'handout-no-print opacity-60'}`}
                        >
                          {/* Review strip — clinician-only, never printed. */}
                          <div className="handout-no-print mb-2.5 flex items-center gap-2.5">
                            <input
                              type="checkbox"
                              id={`${titleId}-${item.id}`}
                              checked={isSelected}
                              disabled={!printable}
                              onChange={() => toggleSelected(item.id)}
                              className="h-4 w-4 shrink-0 accent-teal-700 disabled:cursor-not-allowed disabled:opacity-40"
                            />
                            <label
                              htmlFor={`${titleId}-${item.id}`}
                              className={`text-[11.5px] font-semibold ${
                                printable ? 'text-slate-600 dark:text-slate-300' : 'text-slate-400 dark:text-slate-500'
                              }`}
                            >
                              {printable ? 'Include on printout' : 'Cannot be printed — no translation'}
                            </label>
                            <div className="ml-auto flex items-center gap-2">
                              <AccuracyBadge score={item.score} size={28} />
                              <span className="leading-tight">
                                <span className={`block text-[11px] font-bold ${status.cls}`}>{status.text}</span>
                                <span className="block text-[9.5px] text-slate-500 dark:text-slate-400">{status.sub}</span>
                              </span>
                              <button
                                type="button"
                                onClick={() => toggleExpanded(item.id)}
                                aria-expanded={isOpen}
                                aria-label="Show what this line came from"
                                title="Show what this line came from"
                                className="flex h-7 w-7 items-center justify-center rounded-full text-slate-400 transition hover:bg-slate-900/5 hover:text-slate-600 dark:hover:bg-white/10 dark:hover:text-slate-300"
                              >
                                <svg viewBox="0 0 24 24" className={`h-4 w-4 transition-transform ${isOpen ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                                  <path d="m6 9 6 6 6-6" />
                                </svg>
                              </button>
                            </div>
                          </div>

                          {/* Printed body: the patient's language leads, because the patient is
                              the one holding this sheet. RTL patient languages lay out
                              right-to-left from the dir attribute alone — no alignment class
                              overrides it. */}
                          <p
                            className="text-[16.5px] leading-relaxed font-[450] text-ink"
                            lang={summary.patientLang}
                            dir={patientDir}
                          >
                            {item.translation ?? '—'}
                          </p>
                          <p
                            className="mt-1.5 text-[12.5px] leading-relaxed text-slate-500 dark:text-slate-400"
                            lang={summary.clinicianLang}
                            dir={clinicianDir}
                          >
                            {item.text}
                          </p>

                          {/* Medication flags PRINT. A brand name is region-specific and this
                              sheet leaves the building, so the generic has to travel with it.
                              Empty is the COMMON case — only catalogue brand names flag, so a
                              generic (hydrocortisone, amoxicillin) yields nothing. Rendering is
                              fully conditional: no container and no reserved space when empty. */}
                          {item.medicationFlags.length > 0 && (
                            <ul className="mt-2 space-y-1">
                              {item.medicationFlags.map((flag, i) => (
                                <li key={i} className="flex flex-wrap items-baseline gap-x-1.5 text-[11.5px] leading-snug text-amber-800 dark:text-amber-300">
                                  <span className="font-semibold" dir="ltr">
                                    {flag.term} → {flag.generic}
                                  </span>
                                  <span>{flag.note}</span>
                                </li>
                              ))}
                            </ul>
                          )}

                          {/* Traceability disclosure: the clinician's means of confirming this
                              line came from something they actually said. */}
                          {isOpen && (
                            <div className="handout-no-print mt-2.5 space-y-2 rounded-lg bg-slate-50 px-3 py-2.5 text-[12px] leading-relaxed dark:bg-slate-900/60">
                              <div>
                                <p className="text-[9.5px] font-bold tracking-widest text-slate-500 uppercase dark:text-slate-400">
                                  You said ({summary.clinicianLang.toUpperCase()}, verbatim)
                                </p>
                                <p className="text-slate-600 dark:text-slate-300" lang={summary.clinicianLang} dir={clinicianDir}>
                                  “{item.sourceQuote}”
                                </p>
                              </div>
                              <div>
                                <p className="text-[9.5px] font-bold tracking-widest text-slate-500 uppercase dark:text-slate-400">
                                  Heard back as ({summary.clinicianLang.toUpperCase()}, blind back-translation)
                                </p>
                                <p className="text-slate-600 dark:text-slate-300" lang={summary.clinicianLang} dir={clinicianDir}>
                                  {item.backTranslation || '—'}
                                </p>
                              </div>
                              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                                {item.score === null
                                  ? 'Meaning survival: unavailable — this line was never scored.'
                                  : `Meaning survival: ${item.score}%`}
                              </p>
                              {item.issues.length > 0 && (
                                <ul className="space-y-1">
                                  {item.issues.map((issue, i) => (
                                    <li key={i} className="flex flex-wrap items-baseline gap-1.5">
                                      <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-[9px] font-bold tracking-wide uppercase text-amber-700 ring-1 ring-amber-300/60 dark:bg-amber-500/15 dark:text-amber-300 dark:ring-amber-500/30">
                                        {issue.type.replace(/_/g, ' ')}
                                      </span>
                                      <span className="text-slate-600 dark:text-slate-300">{issue.detail}</span>
                                    </li>
                                  ))}
                                </ul>
                              )}
                            </div>
                          )}
                        </li>
                      )
                    })}
                  </ul>
                </section>
              )
            })
          )}

          {/* Printed footer — the same promise the app makes everywhere else. */}
          <footer className="mt-8 border-t border-slate-900/10 pt-3 text-[10.5px] leading-relaxed text-slate-500 dark:border-white/10 dark:text-slate-400">
            <p>
              This sheet is a translation aid produced by Contexta from your consultation. Contexta translates. It never
              diagnoses. If anything here is unclear, ask your clinician or pharmacist before acting on it.
            </p>
          </footer>
        </div>
      </div>
    )
  }

  return createPortal(
    <div
      className="handout-overlay fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/40 px-4 py-6 backdrop-blur-md dark:bg-black/60"
      onClick={overlayClick}
    >
      {body}
    </div>,
    document.body,
  )
}
