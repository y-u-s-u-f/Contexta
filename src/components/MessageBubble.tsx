import { useState } from 'react'
import type { Anchor, Exchange } from '../lib/types'
import { CONFIDENCE_THRESHOLD, SPEAKER_META } from '../lib/types'
import type { EscalationTrigger } from '../lib/api'
import { langNative, dirOf } from '../lib/languages'
import AccuracyBadge from './AccuracyBadge'
import ConfirmationCard from './ConfirmationCard'

interface Props {
  exchange: Exchange
  playing: boolean
  onConfirm: () => void
  onDiscard: () => void
  onRetry: () => void
  onPlayToggle: () => void
  onEscalate: (trigger: EscalationTrigger[]) => void
}

const STAGE_LABEL: Record<string, string> = {
  translating: 'Translating…',
  backtranslating: 'Back-translating to verify…',
  verifying: 'Scoring meaning survival…',
}

// Issue taxonomy: maps type string → human label + severity tier
const ISSUE_META: Record<string, { label: string; tier: 'high' | 'moderate' | 'neutral' }> = {
  fabrication:              { label: 'Fabrication',              tier: 'high' },
  critical_omission:        { label: 'Critical omission',        tier: 'high' },
  semantic_distortion:      { label: 'Semantic distortion',      tier: 'moderate' },
  terminology_substitution: { label: 'Terminology substitution', tier: 'moderate' },
}

function issueInfo(type: string): { label: string; tier: 'high' | 'moderate' | 'neutral' } {
  return ISSUE_META[type] ?? { label: type, tier: 'neutral' }
}

function issueBadgeCls(tier: 'high' | 'moderate' | 'neutral'): string {
  if (tier === 'high')     return 'bg-rose-100 text-rose-700 ring-1 ring-rose-300/60 dark:bg-rose-500/15 dark:text-rose-300 dark:ring-rose-500/30'
  if (tier === 'moderate') return 'bg-amber-100 text-amber-700 ring-1 ring-amber-300/60 dark:bg-amber-500/15 dark:text-amber-300 dark:ring-amber-500/30'
  return 'bg-slate-100 text-slate-600 ring-1 ring-slate-200 dark:bg-slate-700/60 dark:text-slate-300 dark:ring-slate-600'
}

// Segment describing a run of text and, when non-null, the index of the anchor whose
// term it matches. Plain runs carry `anchorIndex: null`.
interface Segment {
  text: string
  anchorIndex: number | null
}

// Pure splitter: cuts `text` into segments, marking case-insensitive matches of each
// anchor's `field` term. Longest terms match first and already-claimed spans are never
// re-wrapped, so overlapping or repeated terms stay safe (no double-wrapping).
function buildSegments(text: string, anchors: Anchor[], field: 'source' | 'target'): Segment[] {
  const lower = text.toLowerCase()
  const terms = anchors
    .map((a, i) => ({ i, term: a[field] }))
    .filter((t) => t.term.length > 0)
    .sort((a, b) => b.term.length - a.term.length)
  const claimed: Array<[number, number]> = []
  const hits: Array<{ start: number; end: number; anchorIndex: number }> = []
  for (const { i, term } of terms) {
    const needle = term.toLowerCase()
    let from = 0
    for (;;) {
      const start = lower.indexOf(needle, from)
      if (start === -1) break
      const end = start + needle.length
      if (!claimed.some(([s, e]) => start < e && end > s)) {
        claimed.push([start, end])
        hits.push({ start, end, anchorIndex: i })
      }
      from = end
    }
  }
  hits.sort((a, b) => a.start - b.start)
  const segments: Segment[] = []
  let cursor = 0
  for (const h of hits) {
    if (h.start > cursor) segments.push({ text: text.slice(cursor, h.start), anchorIndex: null })
    segments.push({ text: text.slice(h.start, h.end), anchorIndex: h.anchorIndex })
    cursor = h.end
  }
  if (cursor < text.length) segments.push({ text: text.slice(cursor), anchorIndex: null })
  return segments
}

// Seconds → m:ss, for the recorded-audio source timestamp.
function mmss(seconds: number): string {
  const t = Math.max(0, Math.floor(seconds))
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`
}

export default function MessageBubble({ exchange: ex, playing, onConfirm, onDiscard, onRetry, onPlayToggle, onEscalate }: Props) {
  const [showDetails, setShowDetails] = useState(false)
  const [openAnchor, setOpenAnchor] = useState<string | null>(null)
  const [showAudio, setShowAudio] = useState(false)
  const isClinician = ex.speaker === 'clinician'
  const pending = ex.status === 'translating' || ex.status === 'backtranslating' || ex.status === 'verifying'
  const humanVerified = ex.status === 'human_verified'
  const settled = ex.status === 'auto' || ex.status === 'confirmed' || humanVerified
  const rejected = ex.status === 'rejected'
  const gated = ex.status === 'needs_confirmation'
  const escalated = ex.status === 'escalated'
  // An escalated translation that never cleared the automatic threshold stays hidden
  // while the human translator works; one that was auto-delivered remains readable.
  const escalatedHidden = escalated && (ex.score === null || ex.score < CONFIDENCE_THRESHOLD)
  // Text the verification chain never cleared stays hidden: gated, errored (verification
  // never completed), and discarded translations must not be readable by the patient.
  const hidden = gated || rejected || ex.status === 'error' || escalatedHidden
  const time = new Date(ex.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

  const accentText = isClinician ? 'text-teal-700 dark:text-teal-400' : 'text-indigo-600 dark:text-indigo-400'
  const accentBg = isClinician ? 'bg-teal-700' : 'bg-indigo-600'

  // Inline MeSH highlighting: wraps matched anchor terms in a clickable, underlined
  // button that reveals the standardized source ↔ target pair. `field` picks which side
  // of the anchor to match — `source` for the original, `target` for the translation.
  const renderHighlighted = (text: string, field: 'source' | 'target') =>
    buildSegments(text, ex.anchors, field).map((seg, i) => {
      if (seg.anchorIndex === null) return seg.text
      const a = ex.anchors[seg.anchorIndex]
      const key = `${field}-${seg.anchorIndex}-${i}`
      const isOpen = openAnchor === key
      return (
        <span key={key} className="relative inline-block">
          <button
            type="button"
            onClick={() => setOpenAnchor(isOpen ? null : key)}
            aria-expanded={isOpen}
            aria-label={`Standardized clinical term: ${a.source} ↔ ${a.target}`}
            className="font-semibold underline decoration-teal-400/60 underline-offset-2 transition hover:decoration-teal-500 dark:decoration-teal-500/60 dark:hover:decoration-teal-400"
          >
            {seg.text}
          </button>
          {isOpen && (
            <span
              role="tooltip"
              className="absolute left-0 top-full z-20 mt-1 w-max max-w-[220px] rounded-lg bg-white px-2.5 py-1.5 text-left text-[11px] font-normal leading-snug text-slate-600 ring-1 ring-slate-900/10 shadow-[0_6px_20px_-6px_rgba(2,32,41,0.35)] dark:bg-slate-800 dark:text-slate-300 dark:ring-white/10 dark:shadow-[0_6px_20px_-6px_rgba(0,0,0,0.6)]"
            >
              <span className="mb-0.5 flex items-center gap-1 text-[9px] font-bold tracking-widest text-teal-700 uppercase dark:text-teal-400">
                <svg viewBox="0 0 24 24" className="h-3 w-3 text-teal-600 dark:text-teal-500" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path d="M12 2 4 5v6c0 5 3.4 9.4 8 11 4.6-1.6 8-6 8-11V5l-8-3Z" />
                  <path d="m9 12 2 2 4-4" />
                </svg>
                MeSH bilingue
              </span>
              <span className="block font-semibold text-ink">{a.source} ↔ {a.target}</span>
              {a.label && a.label.toLowerCase() !== a.source.toLowerCase() && (
                <span className="mt-0.5 block text-[10px] text-slate-500 dark:text-slate-400">Standard term: {a.label}</span>
              )}
            </span>
          )}
        </span>
      )
    })

  return (
    <div className={`msg-enter flex ${isClinician ? 'justify-start' : 'justify-end'}`}>
      <div
        className={`w-full max-w-[600px] rounded-2xl bg-white px-4 py-3.5 ring-1 ring-slate-900/5 shadow-[0_1px_2px_rgba(2,32,41,0.05),0_10px_28px_-14px_rgba(2,32,41,0.18)] sm:w-[85%] dark:bg-slate-800 dark:ring-white/10 dark:shadow-[0_1px_2px_rgba(0,0,0,0.25),0_10px_28px_-14px_rgba(0,0,0,0.5)] ${
          isClinician ? 'rounded-tl-md' : 'rounded-tr-md'
        } ${rejected ? 'opacity-55' : ''}`}
      >
        {/* Speaker + time */}
        <div className="mb-1.5 flex items-center gap-1.5">
          <span className={`h-2 w-2 rounded-full ${accentBg}`} />
          <span className={`text-[10.5px] font-bold tracking-wider uppercase ${accentText}`}>
            {`${SPEAKER_META[ex.speaker].label} · ${langNative(ex.sourceLang)}`}
          </span>
          <span className="ml-auto text-[10.5px] text-slate-500 dark:text-slate-400">{time}</span>
        </div>

        {/* Original (what this person said) */}
        <p className="text-[13px] leading-relaxed text-slate-500 dark:text-slate-400" lang={ex.sourceLang} dir={dirOf(ex.sourceLang)}>{renderHighlighted(ex.original, 'source')}</p>

        {/* Recorded-audio source: timestamp chip that reveals an inline replay of the
            exact dictated clip, seeked to audioStart. Absent for text-typed exchanges. */}
        {ex.audioUrl && (
          <div className="mt-1.5">
            <button
              type="button"
              onClick={() => setShowAudio((v) => !v)}
              aria-expanded={showAudio}
              aria-label={showAudio ? 'Hide source audio' : 'Replay source audio'}
              className="inline-flex items-center gap-1 rounded-full bg-slate-900/5 px-2 py-0.5 text-[10.5px] font-medium text-slate-500 transition hover:text-slate-700 dark:bg-white/10 dark:text-slate-400 dark:hover:text-slate-200"
            >
              <svg viewBox="0 0 24 24" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <rect x="9" y="2" width="6" height="12" rx="3" />
                <path d="M5 10a7 7 0 0 0 14 0M12 19v3" />
              </svg>
              {mmss(ex.audioStart ?? 0)}
            </button>
            {showAudio && (
              <audio
                src={ex.audioUrl}
                controls
                preload="metadata"
                onLoadedMetadata={(e) => {
                  e.currentTarget.currentTime = ex.audioStart ?? 0
                }}
                onPlay={(e) => {
                  const start = ex.audioStart ?? 0
                  if (e.currentTarget.currentTime < start) e.currentTarget.currentTime = start
                }}
                onTimeUpdate={(e) => {
                  // Stop at audioEnd only when it's a real sub-segment, not the whole clip.
                  const end = ex.audioEnd ?? 0
                  if (end > (ex.audioStart ?? 0) && e.currentTarget.currentTime >= end) e.currentTarget.pause()
                }}
                className="mt-1.5 h-8 w-full max-w-[280px]"
              />
            )}
          </div>
        )}

        <div className="my-2.5 flex items-center gap-2">
          <span className="h-px flex-1 bg-slate-100 dark:bg-slate-700" />
          <svg viewBox="0 0 24 24" className="h-3 w-3 text-slate-300 dark:text-slate-600" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M12 5v14m0 0-5-5m5 5 5-5" />
          </svg>
          <span className="h-px flex-1 bg-slate-100 dark:bg-slate-700" />
        </div>

        {/* Translation (what the other person reads) */}
        <div className="relative">
          <p
            className={`text-[16.5px] leading-relaxed font-[450] text-ink ${
              ex.status === 'translating' && ex.translation ? 'streaming-caret' : ''
            } ${hidden ? 'blur-[7px] select-none' : ''} ${rejected ? 'line-through decoration-rose-300 dark:decoration-rose-500/60' : ''}`}
            lang={ex.targetLang}
            dir={dirOf(ex.targetLang)}
            aria-hidden={hidden}
          >
            {hidden || !ex.translation
              ? ex.translation || (ex.status === 'translating' ? ' ' : '')
              : renderHighlighted(ex.translation, 'target')}
          </p>
          {(gated || escalatedHidden) && (
            <div className="absolute inset-0 flex items-center justify-center">
              <span
                className={`flex items-center gap-1.5 rounded-full bg-white/95 px-3 py-1.5 text-[11.5px] font-semibold ring-1 shadow-sm dark:bg-slate-800/95 ${
                  gated
                    ? 'text-amber-700 ring-amber-200 dark:text-amber-400 dark:ring-amber-500/30'
                    : 'text-sky-700 ring-sky-200 dark:text-sky-400 dark:ring-sky-500/30'
                }`}
              >
                <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <rect x="5" y="11" width="14" height="10" rx="2" />
                  <path d="M8 11V7a4 4 0 0 1 8 0v4" />
                </svg>
                {gated ? 'Awaiting clinician review' : 'Awaiting human translator'}
              </span>
            </div>
          )}
        </div>

        {/* MeSH anchor chips */}
        {ex.anchors.length > 0 && !rejected && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {ex.anchors.map((a, i) => (
              <span
                key={i}
                className="inline-flex items-center gap-1 rounded-full bg-teal-50 px-2 py-0.5 text-[10.5px] font-medium text-teal-800 ring-1 ring-teal-600/15 dark:bg-teal-500/10 dark:text-teal-300 dark:ring-teal-400/20"
                title="Verified clinical term — Le MeSH bilingue (Inserm/NLM)"
              >
                <svg viewBox="0 0 24 24" className="h-3 w-3 text-teal-600 dark:text-teal-500" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path d="M12 2 4 5v6c0 5 3.4 9.4 8 11 4.6-1.6 8-6 8-11V5l-8-3Z" />
                  <path d="m9 12 2 2 4-4" />
                </svg>
                {a.source} → {a.target}
              </span>
            ))}
          </div>
        )}

        {/* SNOMED CT / ICD-10 domain enrichment chips */}
        {ex.enrichment && !rejected &&
          (ex.enrichment.domains.length > 0 ||
            ex.enrichment.snomed.length > 0 ||
            ex.enrichment.icd10.length > 0) && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {ex.enrichment.domains.map((d, i) => (
                <span
                  key={`dom-${i}`}
                  className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2 py-0.5 text-[10.5px] font-medium text-indigo-800 ring-1 ring-indigo-600/15 dark:bg-indigo-500/10 dark:text-indigo-300 dark:ring-indigo-400/20"
                  title="Clinical specialty inferred from SNOMED CT / ICD-10 enrichment"
                >
                  <svg viewBox="0 0 24 24" className="h-3 w-3 text-indigo-600 dark:text-indigo-400" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                    <circle cx="12" cy="12" r="9" />
                    <path d="M12 8v8M8 12h8" />
                  </svg>
                  {d}
                </span>
              ))}
              {ex.enrichment.snomed.map((s, i) => (
                <span
                  key={`sct-${i}`}
                  className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[10.5px] font-medium text-slate-700 ring-1 ring-slate-500/15 dark:bg-slate-500/10 dark:text-slate-300 dark:ring-slate-400/20"
                  title={s.hierarchyPath.length ? `SNOMED CT ${s.conceptId} — ${s.hierarchyPath.join(' › ')}` : `SNOMED CT ${s.conceptId}`}
                >
                  SNOMED {s.conceptId} · {s.term}
                </span>
              ))}
              {ex.enrichment.icd10.map((c, i) => (
                <span
                  key={`icd-${i}`}
                  className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[10.5px] font-medium text-slate-700 ring-1 ring-slate-500/15 dark:bg-slate-500/10 dark:text-slate-300 dark:ring-slate-400/20"
                  title={`ICD-10-CA ${c.code} — ${c.term}`}
                >
                  ICD-10 {c.code}
                </span>
              ))}
            </div>
          )}

        {/* Status footer */}
        {pending && (
          <div role="status" aria-live="polite" className="mt-2.5 flex items-center gap-2 text-[11.5px] font-medium text-slate-500 dark:text-slate-400">
            <span className="flex gap-0.5">
              <span className="thinking-dot h-1 w-1 rounded-full bg-slate-400 dark:bg-slate-500" />
              <span className="thinking-dot h-1 w-1 rounded-full bg-slate-400 dark:bg-slate-500" />
              <span className="thinking-dot h-1 w-1 rounded-full bg-slate-400 dark:bg-slate-500" />
            </span>
            {STAGE_LABEL[ex.status]}
          </div>
        )}

        {escalated && (
          <div role="status" aria-live="polite" className="mt-2.5 flex items-center gap-2.5">
            <AccuracyBadge score={ex.score} size={34} variant="escalated" />
            <div className="leading-tight">
              <p className="text-[11.5px] font-bold text-sky-700 dark:text-sky-400">Waiting for human translator…</p>
              <p className="text-[10px] text-slate-500 dark:text-slate-400">sent for professional review</p>
            </div>
          </div>
        )}

        {settled && (
          <div role="status" aria-live="polite" className="mt-2.5 flex items-center gap-2.5">
            <AccuracyBadge score={ex.score} size={34} variant={humanVerified ? 'human_verified' : undefined} />
            <div className="leading-tight">
              {ex.status === 'auto' ? (
                <>
                  {/* Borderline (90-94) auto-deliveries echo the amber gauge tier instead of green */}
                  <p className={`text-[11.5px] font-bold ${ex.score !== null && ex.score >= 95 ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'}`}>
                    Meaning verified
                  </p>
                  <p className="text-[10px] text-slate-500 dark:text-slate-400">independent back-translation check</p>
                </>
              ) : humanVerified ? (
                <>
                  <p className="text-[11.5px] font-bold text-sky-700 dark:text-sky-400">Human verified</p>
                  <p className="text-[10px] text-slate-500 dark:text-slate-400">corrected by a professional translator</p>
                </>
              ) : (
                <>
                  <p className="text-[11.5px] font-bold text-amber-700 dark:text-amber-400">Clinician-confirmed</p>
                  <p className="text-[10px] text-slate-500 dark:text-slate-400">reviewed and approved manually</p>
                </>
              )}
            </div>
            <div className="ml-auto flex items-center gap-1">
              {!humanVerified && (
                <button
                  type="button"
                  onClick={() => onEscalate(['manual'])}
                  title="Request human translator"
                  aria-label="Request human translator"
                  className="flex h-8 w-8 items-center justify-center rounded-full text-slate-400 transition hover:bg-slate-900/5 hover:text-slate-600 dark:hover:bg-white/10 dark:hover:text-slate-300"
                >
                  <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                    <path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2" />
                    <circle cx="12" cy="7" r="4" />
                  </svg>
                </button>
              )}
              <button
                type="button"
                onClick={onPlayToggle}
                title={playing ? 'Stop playback' : `Play aloud (${langNative(ex.targetLang)})`}
                aria-label={playing ? 'Stop playback' : 'Play translation aloud'}
                className={`flex h-8 w-8 items-center justify-center rounded-full transition ${
                  playing ? `${isClinician ? 'bg-teal-700' : 'bg-indigo-600'} text-white` : 'text-slate-400 hover:bg-slate-900/5 hover:text-slate-600 dark:hover:bg-white/10 dark:hover:text-slate-300'
                }`}
              >
                {playing ? (
                  <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="currentColor" aria-hidden>
                    <rect x="6" y="6" width="12" height="12" rx="2" />
                  </svg>
                ) : (
                  <svg viewBox="0 0 24 24" className="h-4.5 w-4.5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                    <path d="M11 5 6 9H3v6h3l5 4V5Z" />
                    <path d="M15.5 8.5a5 5 0 0 1 0 7M18.4 5.6a9 9 0 0 1 0 12.8" />
                  </svg>
                )}
              </button>
              <button
                type="button"
                onClick={() => setShowDetails((v) => !v)}
                title="Verification details"
                aria-label="Verification details"
                aria-expanded={showDetails}
                className="flex h-8 w-8 items-center justify-center rounded-full text-slate-400 transition hover:bg-slate-900/5 hover:text-slate-600 dark:hover:bg-white/10 dark:hover:text-slate-300"
              >
                <svg
                  viewBox="0 0 24 24"
                  className={`h-4 w-4 transition-transform ${showDetails ? 'rotate-180' : ''}`}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden
                >
                  <path d="m6 9 6 6 6-6" />
                </svg>
              </button>
            </div>
          </div>
        )}

        {settled && showDetails && (
          <div className="mt-2 space-y-2 rounded-xl bg-slate-50 px-3 py-2.5 text-[12px] leading-relaxed dark:bg-slate-900/60">
            <div>
              <p className="text-[9.5px] font-bold tracking-widest text-slate-500 uppercase dark:text-slate-400">
                Heard back as ({ex.sourceLang.toUpperCase()}, blind back-translation)
              </p>
              <p className="text-slate-600 dark:text-slate-300" lang={ex.sourceLang} dir={dirOf(ex.sourceLang)}>{ex.backTranslation || '—'}</p>
            </div>
            {ex.summary && (
              <div>
                <p className="text-[9.5px] font-bold tracking-widest text-slate-500 uppercase dark:text-slate-400">Verifier's note</p>
                <p className="text-slate-600 dark:text-slate-300">{ex.summary}</p>
              </div>
            )}
            {ex.issues.length > 0 && (
              <div>
                <p className="text-[9.5px] font-bold tracking-widest text-slate-500 uppercase dark:text-slate-400">Issues flagged</p>
                <div className="mt-1 space-y-1.5">
                  {ex.issues.map((issue, i) => {
                    const { label, tier } = issueInfo(issue.type)
                    const cls = issueBadgeCls(tier)
                    return (
                      <div key={i} className="flex flex-wrap items-baseline gap-1.5">
                        <span className={`shrink-0 rounded-full px-2 py-0.5 text-[9.5px] font-bold tracking-wide uppercase ${cls}`}>
                          {label}
                        </span>
                        {tier !== 'neutral' && (
                          <span className={`shrink-0 rounded-full px-1.5 py-0.5 text-[8.5px] font-bold tracking-wide uppercase ${cls}`}>
                            {tier === 'high' ? 'HIGH' : 'MODERATE'}
                          </span>
                        )}
                        <span className="text-slate-600 dark:text-slate-300">{issue.detail}</span>
                      </div>
                    )
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        {rejected && (
          <p className="mt-2 text-[11.5px] font-semibold text-rose-500 dark:text-rose-400">
            Discarded — the message is being rephrased.
          </p>
        )}

        {ex.status === 'error' && (
          <div role="alert" className="mt-2.5 flex items-center gap-2 rounded-xl bg-rose-50 px-3 py-2.5 ring-1 ring-rose-200 dark:bg-rose-950/40 dark:ring-rose-500/30">
            <p className="min-w-0 flex-1 text-[12px] leading-snug text-rose-700 dark:text-rose-300">{ex.error ?? 'Translation failed.'}</p>
            <button
              type="button"
              onClick={onRetry}
              className="shrink-0 rounded-full bg-rose-600 px-3 py-1.5 text-[11.5px] font-semibold text-white transition hover:bg-rose-700"
            >
              Retry
            </button>
          </div>
        )}

        {ex.status === 'needs_confirmation' && (
          <ConfirmationCard
            exchange={ex}
            onConfirm={onConfirm}
            onDiscard={onDiscard}
            onEscalate={() => onEscalate(ex.routing?.reasons.length ? ex.routing.reasons : ['manual'])}
          />
        )}
      </div>
    </div>
  )
}
