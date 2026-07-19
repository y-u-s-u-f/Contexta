import { useMemo, useState } from 'react'
import type { Escalation } from '../lib/types'
import { langNative } from '../lib/languages'
import { AuthError, releaseEscalation, resolveEscalation } from './api'
import { buildParts, collectEditedSpans, joinParts, type Part } from './spans'
import { PairLabel, REASON_META, ScorePill, TriggerBadges } from './ui'

interface Props {
  escalation: Escalation
  token: string
  onDone: () => void
  onAuthExpired: () => void
}

const SECTION_LABEL = 'text-[9.5px] font-bold tracking-widest text-slate-500 uppercase dark:text-slate-400'
const CARD =
  'rounded-2xl bg-white px-4 py-3.5 ring-1 ring-slate-900/5 shadow-[0_1px_2px_rgba(2,32,41,0.05),0_10px_28px_-14px_rgba(2,32,41,0.18)] dark:bg-slate-800 dark:ring-white/10 dark:shadow-[0_1px_2px_rgba(0,0,0,0.25),0_10px_28px_-14px_rgba(0,0,0,0.5)]'

export default function Review({ escalation, token, onDone, onAuthExpired }: Props) {
  const ex = escalation.exchange
  const suspectSpans = ex.routing?.suspectSpans ?? []

  // Parts are built ONCE from the original AI draft + suspect spans; edits only
  // swap a span part's `current` text, so untouched spans keep highlighting
  // correctly regardless of how earlier edits changed the text length.
  const [parts, setParts] = useState<Part[]>(() => buildParts(ex.translation, suspectSpans))
  const [openIdx, setOpenIdx] = useState<number | null>(null)
  const [editValue, setEditValue] = useState('')
  // Non-null once the translator typed directly into the textarea; the
  // highlight view then goes inert ("manually edited") and this wins.
  const [manualDraft, setManualDraft] = useState<string | null>(null)
  const [busy, setBusy] = useState<'resolve' | 'release' | null>(null)
  const [error, setError] = useState<string | null>(null)

  const derivedDraft = useMemo(() => joinParts(parts), [parts])
  const workingDraft = manualDraft ?? derivedDraft
  const editedSpans = useMemo(() => collectEditedSpans(parts), [parts])
  const dirty = workingDraft !== ex.translation
  const manuallyEdited = manualDraft !== null

  const openEditor = (index: number) => {
    if (manuallyEdited) return
    const part = parts[index]
    if (part?.kind !== 'span') return
    setOpenIdx(openIdx === index ? null : index)
    setEditValue(part.current)
  }

  const applyEdit = () => {
    if (openIdx === null) return
    setParts((prev) =>
      prev.map((p, i) =>
        i === openIdx && p.kind === 'span' ? { ...p, current: editValue, edited: editValue !== p.original } : p,
      ),
    )
    setOpenIdx(null)
  }

  const onTextareaChange = (value: string) => {
    // One-way sync: typing back to the exact derived draft re-arms the highlights.
    setManualDraft(value === derivedDraft ? null : value)
    setOpenIdx(null)
  }

  const run = async (kind: 'resolve' | 'release') => {
    if (busy) return
    setBusy(kind)
    setError(null)
    try {
      if (kind === 'resolve') await resolveEscalation(token, escalation.id, workingDraft, editedSpans)
      else await releaseEscalation(token, escalation.id)
      onDone()
    } catch (err) {
      if (err instanceof AuthError) {
        onAuthExpired()
        return
      }
      setError(err instanceof Error ? err.message : 'The request failed.')
      setBusy(null)
    }
  }

  const usedReasons = [...new Set(parts.flatMap((p) => (p.kind === 'span' ? [p.span.reason] : [])))]

  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-6">
      {/* Context bar */}
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <h1 className="mr-1 font-brand text-[20px] font-semibold tracking-tight text-ink">Review</h1>
        <PairLabel sourceLang={escalation.sourceLang} targetLang={escalation.targetLang} />
        <TriggerBadges trigger={escalation.trigger} />
        <ScorePill score={ex.score} />
      </div>

      <div className="space-y-3">
        {/* Original */}
        <section className={CARD}>
          <p className={SECTION_LABEL}>Original — {langNative(escalation.sourceLang)}</p>
          <p className="mt-1.5 text-[15px] leading-relaxed text-ink" lang={escalation.sourceLang} dir="auto">
            {ex.original}
          </p>
        </section>

        {/* AI draft with suspect spans */}
        <section className={CARD}>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <p className={SECTION_LABEL}>AI draft — {langNative(escalation.targetLang)}</p>
            {usedReasons.length > 0 && (
              <span className="ml-auto flex flex-wrap items-center gap-x-3 gap-y-1 text-[10.5px] text-slate-500 dark:text-slate-400">
                {usedReasons.map((r) => (
                  <span key={r} className="inline-flex items-center gap-1">
                    <span className={`t-dot ${REASON_META[r].dotClass}`} /> {REASON_META[r].label}
                  </span>
                ))}
              </span>
            )}
          </div>

          <p
            className={`mt-1.5 text-[16.5px] leading-relaxed font-[450] text-ink ${manuallyEdited ? 't-marks-inert opacity-60' : ''}`}
            lang={escalation.targetLang}
            dir="auto"
          >
            {parts.map((part, i) => {
              if (part.kind === 'text') return <span key={i}>{part.text}</span>
              const meta = REASON_META[part.span.reason]
              const isOpen = openIdx === i
              return (
                <span key={i} className="relative inline">
                  <button
                    type="button"
                    onClick={() => openEditor(i)}
                    disabled={manuallyEdited}
                    aria-expanded={isOpen}
                    title={`${meta.label}${part.span.suggestion ? ` — suggestion: ${part.span.suggestion}` : ''}`}
                    className={`t-mark ${meta.markClass} ${part.edited ? 't-mark-edited' : ''}`}
                  >
                    {part.current}
                  </button>
                  {isOpen && (
                    <span className="absolute start-0 top-full z-20 mt-1.5 block w-[280px] max-w-[80vw] rounded-xl bg-white p-3 text-start ring-1 ring-slate-900/10 shadow-[0_6px_20px_-6px_rgba(2,32,41,0.35)] dark:bg-slate-800 dark:ring-white/10 dark:shadow-[0_6px_20px_-6px_rgba(0,0,0,0.6)]">
                      <span className="flex items-center gap-1.5">
                        <span className={`t-dot ${meta.dotClass}`} />
                        <span className="text-[10px] font-bold tracking-widest text-slate-500 uppercase dark:text-slate-400">
                          {meta.label}
                        </span>
                      </span>
                      {part.span.suggestion && (
                        <span className="mt-1.5 flex items-baseline gap-1.5 text-[12px] text-slate-600 dark:text-slate-300">
                          <span className="min-w-0">
                            Suggestion: <span className="font-semibold text-ink" dir="auto">{part.span.suggestion}</span>
                          </span>
                          <button
                            type="button"
                            onClick={() => setEditValue(part.span.suggestion!)}
                            className="shrink-0 rounded-full bg-teal-700/10 px-2 py-0.5 text-[10.5px] font-semibold text-teal-700 transition hover:bg-teal-700/20 dark:bg-teal-400/10 dark:text-teal-400 dark:hover:bg-teal-400/20"
                          >
                            Use
                          </button>
                        </span>
                      )}
                      <input
                        type="text"
                        value={editValue}
                        onChange={(e) => setEditValue(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') applyEdit()
                          if (e.key === 'Escape') setOpenIdx(null)
                        }}
                        dir="auto"
                        lang={escalation.targetLang}
                        autoFocus
                        className="mt-2 w-full rounded-lg bg-slate-50 px-2.5 py-1.5 text-[13px] text-ink ring-1 ring-slate-900/10 outline-none focus:ring-2 focus:ring-teal-600/50 dark:bg-slate-900/60 dark:ring-white/10"
                      />
                      <span className="mt-2 flex justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => setOpenIdx(null)}
                          className="rounded-full px-3 py-1 text-[11.5px] font-semibold text-slate-500 transition hover:bg-slate-900/5 dark:text-slate-400 dark:hover:bg-white/10"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={applyEdit}
                          className="rounded-full bg-teal-700 px-3 py-1 text-[11.5px] font-semibold text-white transition hover:bg-teal-800"
                        >
                          Apply
                        </button>
                      </span>
                    </span>
                  )}
                </span>
              )
            })}
          </p>

          {manuallyEdited && (
            <p className="mt-2 flex items-center gap-2 text-[11.5px] font-medium text-amber-700 dark:text-amber-400">
              Manually edited below — highlights show the original AI draft.
              <button
                type="button"
                onClick={() => setManualDraft(null)}
                className="rounded-full bg-amber-100 px-2 py-0.5 text-[10.5px] font-semibold text-amber-700 ring-1 ring-amber-300/60 transition hover:bg-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:ring-amber-500/30 dark:hover:bg-amber-500/25"
              >
                Revert to span edits
              </button>
            </p>
          )}
          {suspectSpans.length === 0 && (
            <p className="mt-2 text-[11.5px] text-slate-500 dark:text-slate-400">
              No suspect spans were flagged — edit freely in the draft below.
            </p>
          )}

          {/* Free-edit fallback: always-visible working draft */}
          <label className="mt-3 block">
            <span className={SECTION_LABEL}>Working draft (sent on resolve)</span>
            <textarea
              value={workingDraft}
              onChange={(e) => onTextareaChange(e.target.value)}
              rows={Math.min(8, Math.max(3, Math.ceil(workingDraft.length / 70)))}
              dir="auto"
              lang={escalation.targetLang}
              className="mt-1 w-full resize-y rounded-xl bg-slate-50 px-3 py-2 text-[14px] leading-relaxed text-ink ring-1 ring-slate-900/10 outline-none focus:ring-2 focus:ring-teal-600/50 dark:bg-slate-900/60 dark:ring-white/10"
            />
          </label>
        </section>

        {/* Verification evidence */}
        <section className={`${CARD} space-y-3`}>
          <div>
            <p className={SECTION_LABEL}>Back-translation ({escalation.sourceLang.toUpperCase()}, blind)</p>
            <p className="mt-1 text-[13px] leading-relaxed text-slate-600 dark:text-slate-300" lang={escalation.sourceLang} dir="auto">
              {ex.backTranslation || '—'}
            </p>
          </div>
          <div>
            <p className={SECTION_LABEL}>Judge verdict</p>
            <div className="mt-1 flex items-baseline gap-2">
              <ScorePill score={ex.score} />
              {ex.summary && <p className="text-[13px] leading-relaxed text-slate-600 dark:text-slate-300">{ex.summary}</p>}
            </div>
            {ex.issues.length > 0 && (
              <ul className="mt-1.5 space-y-1">
                {ex.issues.map((issue, i) => (
                  <li key={i} className="flex flex-wrap items-baseline gap-1.5 text-[12.5px]">
                    <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-[9.5px] font-bold tracking-wide text-amber-700 uppercase ring-1 ring-amber-300/60 dark:bg-amber-500/15 dark:text-amber-300 dark:ring-amber-500/30">
                      {issue.type.replace(/_/g, ' ')}
                    </span>
                    <span className="text-slate-600 dark:text-slate-300">{issue.detail}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {ex.anchors.length > 0 && (
            <div>
              <p className={SECTION_LABEL}>Term anchors</p>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {ex.anchors.map((a, i) => (
                  <span
                    key={i}
                    className="inline-flex items-center gap-1 rounded-full bg-teal-50 px-2 py-0.5 text-[10.5px] font-medium text-teal-800 ring-1 ring-teal-600/15 dark:bg-teal-500/10 dark:text-teal-300 dark:ring-teal-400/20"
                    title={a.label ? `Standard term: ${a.label}` : 'Verified clinical term'}
                  >
                    <span dir="auto">{a.source}</span> → <span dir="auto">{a.target}</span>
                    {a.label && a.label.toLowerCase() !== a.source.toLowerCase() && (
                      <span className="text-teal-600/80 dark:text-teal-400/80">· {a.label}</span>
                    )}
                  </span>
                ))}
              </div>
            </div>
          )}
          {ex.enrichment && ex.enrichment.domains.length > 0 && (
            <div>
              <p className={SECTION_LABEL}>Clinical domains</p>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {ex.enrichment.domains.map((d, i) => (
                  <span
                    key={i}
                    className="rounded-full bg-indigo-50 px-2 py-0.5 text-[10.5px] font-medium text-indigo-800 ring-1 ring-indigo-600/15 dark:bg-indigo-500/10 dark:text-indigo-300 dark:ring-indigo-400/20"
                  >
                    {d}
                  </span>
                ))}
              </div>
            </div>
          )}
        </section>

        {error && (
          <div role="alert" className="rounded-xl bg-rose-50 px-3 py-2 text-[12px] text-rose-700 ring-1 ring-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:ring-rose-500/30">
            {error}
          </div>
        )}

        {/* Actions */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => run('release')}
            disabled={busy !== null}
            className="rounded-full px-4 py-2 text-[12.5px] font-semibold text-slate-500 ring-1 ring-slate-900/10 transition hover:bg-slate-900/5 hover:text-slate-700 disabled:cursor-not-allowed disabled:opacity-50 dark:text-slate-400 dark:ring-white/10 dark:hover:bg-white/10 dark:hover:text-slate-200"
          >
            {busy === 'release' ? 'Releasing…' : 'Release to queue'}
          </button>
          <div className="ml-auto flex gap-2">
            <button
              type="button"
              onClick={() => run('resolve')}
              disabled={busy !== null || dirty}
              title={dirty ? 'Draft was modified — use Submit correction' : 'Resolve with the AI draft as-is'}
              className="rounded-full bg-white px-4 py-2 text-[12.5px] font-semibold text-teal-700 ring-1 ring-teal-700/30 transition hover:bg-teal-700/5 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-slate-800 dark:text-teal-400 dark:ring-teal-400/30 dark:hover:bg-teal-400/10"
            >
              Approve draft
            </button>
            <button
              type="button"
              onClick={() => run('resolve')}
              disabled={busy !== null || !dirty || !workingDraft.trim()}
              title={dirty ? 'Resolve with your corrected draft' : 'No changes yet'}
              className="rounded-full bg-teal-700 px-4 py-2 text-[12.5px] font-semibold text-white shadow-md shadow-teal-700/25 transition hover:bg-teal-800 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busy === 'resolve' ? 'Submitting…' : 'Submit correction'}
            </button>
          </div>
        </div>
      </div>
    </main>
  )
}
