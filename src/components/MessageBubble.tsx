import { useCallback, useEffect, useRef, useState } from 'react'
import type { Anchor, Exchange } from '../lib/types'
import { CONFIDENCE_THRESHOLD, SPEAKER_META } from '../lib/types'
import type { EscalationTrigger } from '../lib/api'
import { langNative, dirOf } from '../lib/languages'
import { setExternalOutputActive } from '../lib/speech'
import AccuracyBadge from './AccuracyBadge'
import ConfirmationCard from './ConfirmationCard'

interface Props {
  exchange: Exchange
  playing: boolean
  // Brief attention cue when a human-verified correction has just landed.
  highlight?: boolean
  onConfirm: () => void
  onDiscard: () => void
  onRetry: () => void
  onPlayToggle: () => void
  onEscalate: (trigger: EscalationTrigger[]) => void
  // Hand the floor back to the clinician to correct a translation the patient already
  // heard. Only offered when this translation was played aloud and then failed
  // verification — see `spokenBeforeVerdict`. Optional: tap-to-talk never reaches that state.
  onRetract?: () => void
  /**
   * Correct the captured original and re-run the translation in place. Absent means this
   * exchange cannot be edited right now — currently only while a human translator holds it.
   */
  onEdit?: (text: string) => void
}

const STAGE_LABEL: Record<string, string> = {
  translating: 'Translating…',
  backtranslating: 'Verifying meaning (back-translation)…',
  verifying: 'Verifying meaning…',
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

export default function MessageBubble({ exchange: ex, playing, highlight, onConfirm, onDiscard, onRetry, onPlayToggle, onEscalate, onRetract, onEdit }: Props) {
  const [showDetails, setShowDetails] = useState(false)
  const [openAnchor, setOpenAnchor] = useState<string | null>(null)
  const [showAudio, setShowAudio] = useState(false)
  // Inline correction of the captured original. `null` = not editing; a string is the draft.
  const [editDraft, setEditDraft] = useState<string | null>(null)
  const editRef = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    const el = editRef.current
    if (editDraft === null || !el) return
    el.focus()
    // Caret at the end rather than selecting the lot: an edit here is almost always fixing
    // one misheard word, and a select-all means the first keystroke destroys the rest.
    el.setSelectionRange(el.value.length, el.value.length)
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
  }, [editDraft === null])

  const commitEdit = () => {
    const next = editDraft ?? ''
    setEditDraft(null)
    if (onEdit && next.trim() && next.trim() !== ex.original) onEdit(next)
  }

  // Replaying a source clip puts sound through the same speaker the VAD is listening to, so
  // ambient mode has to be deaf for its duration or the clinician's own recording gets
  // captured and translated as a fresh turn. speech.ts owns the gate; we just hold it.
  //
  // Held via a ref-guarded toggle because the counter in speech.ts is global: an unpaired
  // release would open the gate on someone else's playback, and an unpaired hold would leave
  // the microphone permanently deaf — the second being much the worse failure.
  const replayHeldRef = useRef(false)
  const holdOutput = useCallback((on: boolean) => {
    if (replayHeldRef.current === on) return
    replayHeldRef.current = on
    setExternalOutputActive(on)
  }, [])
  // Collapsing the disclosure unmounts the element mid-play, which fires no `pause` event.
  // Unmounting the whole bubble is the same story. Both must release the hold.
  useEffect(() => {
    if (!showAudio) holdOutput(false)
  }, [showAudio, holdOutput])
  useEffect(() => () => holdOutput(false), [holdOutput])
  const isClinician = ex.speaker === 'clinician'
  const pending = ex.status === 'translating' || ex.status === 'backtranslating' || ex.status === 'verifying'
  const humanVerified = ex.status === 'human_verified'
  const settled = ex.status === 'auto' || ex.status === 'confirmed' || humanVerified
  const rejected = ex.status === 'rejected'
  const gated = ex.status === 'needs_confirmation'
  const escalated = ex.status === 'escalated'
  const escPhase = ex.escalation?.phase
  // Once the review window elapses (timed_out), we stop hiding the machine translation
  // so the patient isn't left staring at a blur indefinitely.
  const escalatedTimedOut = escalated && escPhase === 'timed_out'
  // An escalated translation that never cleared the automatic threshold stays hidden
  // while the human translator works; one that was auto-delivered remains readable, and
  // a timed-out review reveals the machine translation as a clearly-badged fallback.
  const escalatedHidden = escalated && !escalatedTimedOut && (ex.score === null || ex.score < CONFIDENCE_THRESHOLD)
  // Text the verification chain never cleared stays hidden: gated, errored (verification
  // never completed), and discarded translations must not be readable by the patient.
  const contained = gated || rejected || ex.status === 'error' || escalatedHidden
  // Ambient mode speaks a translation the instant the forward pass finishes, so the
  // verdict can arrive after the patient has already heard it. When that happens the
  // usual containment story is void — the words left the room before we could gate them.
  const spokenBeforeVerdict = contained && ex.spokenAt != null
  // …and so the blur comes off. Blurring exists to stop the patient reading an unverified
  // translation over the clinician's shoulder; once they have HEARD it that argument is
  // gone, and all the blur still does is stop the one person who can act on it — the
  // clinician — from reading what was just said in their name.
  const hidden = contained && !spokenBeforeVerdict
  const time = new Date(ex.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

  // Medication-trust surfacing: advisory metadata from the server (never gates). Present
  // whenever the detector found a drug name on either side, or routing flagged pharmacy terms.
  const meds = ex.medications
  const pharmacyRouting = ex.routing?.reasons.includes('pharmacy_terms') ?? false
  const hasMeds = (meds?.detected.length ?? 0) > 0 || pharmacyRouting
  // Deduped list of detected drugs (source + translation sides collapsed by matched text).
  const medList: { term: string; generic: string; isBrand: boolean }[] = []
  if (meds) {
    const seen = new Set<string>()
    for (const d of meds.detected) {
      const key = d.term.toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      medList.push({ term: d.term, generic: d.generic, isBrand: d.isBrand })
    }
  }

  // When medications are present, expand the back-translation disclosure by default the first
  // time the exchange settles, so the clinician can eyeball the round-trip without hunting for
  // the chevron. Only auto-opens once — the user stays free to collapse it afterward.
  const autoOpenedRef = useRef(false)
  useEffect(() => {
    if (settled && hasMeds && !autoOpenedRef.current) {
      autoOpenedRef.current = true
      setShowDetails(true)
    }
  }, [settled, hasMeds])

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
            onClick={(e) => {
              // The original text is click-to-edit; opening a term's tooltip is not an edit.
              e.stopPropagation()
              setOpenAnchor(isOpen ? null : key)
            }}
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
        } ${rejected ? 'opacity-55' : ''} ${
          highlight ? 'ring-2 ring-sky-400/70 transition-shadow dark:ring-sky-400/60' : 'transition-shadow'
        }`}
      >
        {/* Speaker + time */}
        <div className="mb-1.5 flex items-center gap-1.5">
          <span className={`h-2 w-2 rounded-full ${accentBg}`} />
          <span className={`text-[10.5px] font-bold tracking-wider uppercase ${accentText}`}>
            {`${SPEAKER_META[ex.speaker].label} · ${langNative(ex.sourceLang)}`}
          </span>
          <span className="ml-auto text-[10.5px] text-slate-500 dark:text-slate-400">{time}</span>
        </div>

        {/* Original (what this person said). Click to correct a mis-transcription: the whole
            chain re-runs on the corrected text, in place. Rendered as a button rather than a
            contentEditable paragraph so the affordance is real for keyboard and screen-reader
            users, and so nothing is editable by accident — this is a clinical transcript. */}
        {editDraft !== null ? (
          <div>
            <textarea
              ref={editRef}
              value={editDraft}
              onChange={(e) => {
                setEditDraft(e.target.value)
                e.target.style.height = 'auto'
                e.target.style.height = `${e.target.scrollHeight}px`
              }}
              onKeyDown={(e) => {
                // Enter saves; Shift+Enter is a newline. Escape abandons the edit entirely —
                // it must not be possible to half-commit a correction.
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  commitEdit()
                } else if (e.key === 'Escape') {
                  e.preventDefault()
                  setEditDraft(null)
                }
              }}
              rows={1}
              lang={ex.sourceLang}
              dir={dirOf(ex.sourceLang)}
              aria-label="Correct what was captured"
              className="w-full resize-none rounded-lg bg-slate-50 px-2.5 py-1.5 text-[13px] leading-relaxed text-ink ring-1 ring-teal-500/40 outline-none focus:ring-2 focus:ring-teal-500/60 dark:bg-slate-900/60"
            />
            <div className="mt-1.5 flex items-center gap-1.5">
              <button
                type="button"
                onClick={commitEdit}
                disabled={!editDraft.trim() || editDraft.trim() === ex.original}
                className="rounded-full bg-teal-700 px-3 py-1 text-[11px] font-semibold text-white transition hover:bg-teal-800 disabled:cursor-not-allowed disabled:opacity-40"
              >
                Save &amp; retranslate
              </button>
              <button
                type="button"
                onClick={() => setEditDraft(null)}
                className="rounded-full px-2.5 py-1 text-[11px] font-semibold text-slate-500 transition hover:bg-slate-900/5 dark:text-slate-400 dark:hover:bg-white/10"
              >
                Cancel
              </button>
              <span className="ml-auto text-[10px] text-slate-400 dark:text-slate-500">Enter to save · Esc to cancel</span>
            </div>
          </div>
        ) : onEdit ? (
          // Deliberately a <p role="button"> rather than a real <button>: the highlighted
          // anchor terms inside it are themselves buttons, and nesting those is invalid HTML
          // that browsers resolve by unnesting — which drops the edit affordance entirely.
          // Keyboard access is wired by hand instead; the anchor buttons stop propagation so
          // opening a MeSH tooltip never starts an edit.
          <p
            role="button"
            tabIndex={0}
            onClick={() => setEditDraft(ex.original)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' && e.key !== ' ') return
              e.preventDefault()
              setEditDraft(ex.original)
            }}
            title="Click to correct what was captured and translate it again"
            aria-label={`Edit captured text: ${ex.original}`}
            className="-mx-1 cursor-text rounded px-1 text-[13px] leading-relaxed text-slate-500 transition hover:bg-slate-900/[0.04] focus-visible:ring-2 focus-visible:ring-teal-500/50 focus-visible:outline-none dark:text-slate-400 dark:hover:bg-white/[0.06]"
            lang={ex.sourceLang}
            dir={dirOf(ex.sourceLang)}
          >
            {renderHighlighted(ex.original, 'source')}
          </p>
        ) : (
          <p className="text-[13px] leading-relaxed text-slate-500 dark:text-slate-400" lang={ex.sourceLang} dir={dirOf(ex.sourceLang)}>{renderHighlighted(ex.original, 'source')}</p>
        )}

        {/* What this replaced. Kept visible rather than tucked into a tooltip: a reader of the
            transcript needs to be able to tell a corrected turn from one that was captured
            cleanly, without hovering over anything. */}
        {ex.editedFrom && editDraft === null && (
          <p className="mt-1 text-[11px] leading-snug text-slate-400 dark:text-slate-500">
            <span className="font-semibold">Edited</span> · originally captured as “{ex.editedFrom}”
          </p>
        )}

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
                  holdOutput(true)
                }}
                // `ended` is not reliably preceded by `pause` across browsers, and `error`
                // can strand the hold entirely — so every exit is wired, and holdOutput is
                // idempotent so the duplicates browsers *do* send cost nothing.
                onPause={() => holdOutput(false)}
                onEnded={() => holdOutput(false)}
                onError={() => holdOutput(false)}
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

        {/* Translation (what the other person reads). The forward translation streams in and
            stays readable immediately; while the verification chain runs we mark it provisional
            with a subtle accent border that settles away once the verdict lands. */}
        <div className={`relative ${pending && ex.translation ? 'rounded-r-md border-l-2 border-teal-300/70 pl-2.5 transition-all dark:border-teal-500/40' : ''}`}>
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
          {(gated || escalatedHidden) && !spokenBeforeVerdict && (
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

        {/* Spoken-before-verdict notice. The one thing the clinician must not have to infer:
            this translation was already played to the patient, and the verification came back
            after the fact. Deliberately states what the patient received rather than what the
            system decided — "awaiting review" would be false here, the review is overdue. */}
        {spokenBeforeVerdict && (
          <div
            className={`mt-2.5 rounded-xl px-3 py-2.5 ring-1 ${
              rejected
                ? 'bg-rose-50/80 ring-rose-200/80 dark:bg-rose-500/10 dark:ring-rose-500/25'
                : 'bg-amber-50/80 ring-amber-200/80 dark:bg-amber-500/10 dark:ring-amber-500/25'
            }`}
          >
            <div
              className={`flex items-center gap-1.5 text-[11px] font-semibold ${
                rejected ? 'text-rose-800 dark:text-rose-300' : 'text-amber-800 dark:text-amber-300'
              }`}
            >
              <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d="M11 5 6 9H3v6h3l5 4V5Z" />
                <path d="M16 9a4 4 0 0 1 0 6" />
                <path d="M19.5 6.5a8 8 0 0 1 0 11" />
              </svg>
              Already spoken aloud
            </div>
            <p className={`mt-1 text-[12px] leading-relaxed ${rejected ? 'text-rose-800/90 dark:text-rose-300/90' : 'text-amber-800/90 dark:text-amber-300/90'}`}>
              {rejected
                ? 'You discarded this after the patient had already heard it. Consider telling them directly that it was wrong.'
                : escalated
                  ? 'The patient heard this before verification finished. A human translator is reviewing it now.'
                  : `The patient heard this before verification finished${ex.score !== null ? `, and it scored ${ex.score}` : ''}. Check it and correct them if the meaning is wrong.`}
            </p>
            {onRetract && !rejected && (
              <button
                type="button"
                onClick={onRetract}
                className="mt-2 rounded-full bg-white px-3 py-1.5 text-[11.5px] font-semibold text-amber-800 ring-1 ring-amber-300 transition hover:bg-amber-50 dark:bg-slate-800 dark:text-amber-300 dark:ring-amber-500/30 dark:hover:bg-amber-500/10"
              >
                Correct this with the patient
              </button>
            )}
          </div>
        )}

        {/* Medication-trust strip — advisory only, never gates. Shown for every readable
            (delivered) message so the clinician can verify drug-name fidelity; gated messages
            surface the same signal through the ConfirmationCard's routing block instead. */}
        {hasMeds && !hidden && (
          <div className="mt-2.5 rounded-xl bg-amber-50/70 px-3 py-2 ring-1 ring-amber-200/70 dark:bg-amber-500/10 dark:ring-amber-500/25">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-800 dark:text-amber-300">
              <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d="M10.5 20.5 3.5 13.5a5 5 0 0 1 7-7l7 7a5 5 0 0 1-7 7Z" />
                <path d="m8.5 8.5 7 7" />
              </svg>
              Contains medication terms — please verify
            </div>
            {medList.length > 0 && (
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {medList.map((m, i) => (
                  <span
                    key={i}
                    className="inline-flex items-center rounded-full bg-white/70 px-2 py-0.5 text-[10.5px] font-medium text-amber-900 ring-1 ring-amber-200/80 dark:bg-slate-800/60 dark:text-amber-200 dark:ring-amber-500/25"
                    title={m.isBrand ? `Brand name — generic: ${m.generic}` : 'Detected medication'}
                  >
                    {m.isBrand ? `${m.term} → ${m.generic}` : m.term}
                  </span>
                ))}
              </div>
            )}
            {meds && meds.flags.length > 0 && (
              <div className="mt-2 space-y-1.5">
                {meds.flags.map((f, i) => (
                  <p key={i} className="flex gap-1.5 text-[10.5px] leading-snug text-amber-800/90 dark:text-amber-300/90">
                    <span className="mt-px shrink-0 rounded-full bg-amber-100 px-1.5 py-0.5 text-[8.5px] font-bold tracking-wide uppercase text-amber-700 ring-1 ring-amber-300/60 dark:bg-amber-500/15 dark:text-amber-300 dark:ring-amber-500/30">
                      {f.type === 'brand' ? 'Brand' : 'Check'}
                    </span>
                    <span>
                      {f.type === 'brand'
                        ? `"${f.term}" is a brand name — brand names vary by region; the generic is ${f.generic}.`
                        : `Couldn't automatically match "${f.term}" (${f.generic}) in the translation — please double-check.`}
                    </span>
                  </p>
                ))}
              </div>
            )}
          </div>
        )}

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

        {escalated && (() => {
          const online = ex.escalation?.translatorsOnline ?? 0
          const position = ex.escalation?.position ?? null
          const onlineLabel = online === 1 ? '1 translator online' : `${online} translators online`
          const claimedBy = ex.escalation?.claimedByName

          if (escalatedTimedOut) {
            return (
              <div role="status" aria-live="polite" className="mt-2.5 flex items-center gap-2.5">
                <AccuracyBadge score={ex.score} size={34} />
                <div className="leading-tight">
                  <p className="text-[11.5px] font-bold text-amber-700 dark:text-amber-400">Machine translation — human review timed out</p>
                  <p className="text-[10px] text-slate-500 dark:text-slate-400">A translator may still correct this later.</p>
                </div>
              </div>
            )
          }

          if (escPhase === 'claimed') {
            return (
              <div role="status" aria-live="polite" className="mt-2.5 flex items-center gap-2.5">
                <AccuracyBadge score={ex.score} size={34} variant="escalated" />
                <div className="leading-tight">
                  <p className="flex items-center gap-1.5 text-[11.5px] font-bold text-sky-700 dark:text-sky-400">
                    {claimedBy ? `${claimedBy} is reviewing…` : 'A translator is reviewing…'}
                    <span className="flex gap-0.5" aria-hidden>
                      <span className="thinking-dot h-1 w-1 rounded-full bg-sky-500 dark:bg-sky-400" />
                      <span className="thinking-dot h-1 w-1 rounded-full bg-sky-500 dark:bg-sky-400" />
                      <span className="thinking-dot h-1 w-1 rounded-full bg-sky-500 dark:bg-sky-400" />
                    </span>
                  </p>
                  <p className="text-[10px] text-slate-500 dark:text-slate-400">Professional human review in progress</p>
                </div>
              </div>
            )
          }

          // queued (default)
          return (
            <div role="status" aria-live="polite" className="mt-2.5 flex items-center gap-2.5">
              <AccuracyBadge score={ex.score} size={34} variant="escalated" />
              <div className="leading-tight">
                <p className="flex items-center gap-1.5 text-[11.5px] font-bold text-sky-700 dark:text-sky-400">
                  In queue for human translator
                  <span className="flex gap-0.5" aria-hidden>
                    <span className="thinking-dot h-1 w-1 rounded-full bg-sky-500 dark:bg-sky-400" />
                    <span className="thinking-dot h-1 w-1 rounded-full bg-sky-500 dark:bg-sky-400" />
                    <span className="thinking-dot h-1 w-1 rounded-full bg-sky-500 dark:bg-sky-400" />
                  </span>
                </p>
                <p className="text-[10px] text-slate-500 dark:text-slate-400">
                  {online === 0
                    ? 'No translator online yet — your request is queued'
                    : `${position ? `#${position} in queue · ` : ''}${onlineLabel}`}
                </p>
              </div>
            </div>
          )
        })()}

        {settled && (
          <div role="status" aria-live="polite" className="mt-2.5 flex items-center gap-2.5">
            <AccuracyBadge score={ex.score} size={34} variant={humanVerified ? 'human_verified' : undefined} />
            <div className="leading-tight">
              {ex.status === 'auto' ? (
                <>
                  {/* Borderline (90-94) auto-deliveries echo the amber gauge tier instead of green */}
                  <p className={`text-[11.5px] font-bold ${ex.score !== null && ex.score >= 95 ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'}`}>
                    Meaning cross-checked
                  </p>
                  <p className="text-[10px] text-slate-500 dark:text-slate-400">independent back-translation</p>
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
              {hasMeds && (
                <p className="mt-0.5 flex items-center gap-1 text-[10px] font-semibold text-amber-700 dark:text-amber-400">
                  <svg viewBox="0 0 24 24" className="h-2.5 w-2.5 shrink-0" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                    <path d="M10.5 20.5 3.5 13.5a5 5 0 0 1 7-7l7 7a5 5 0 0 1-7 7Z" />
                    <path d="m8.5 8.5 7 7" />
                  </svg>
                  Medication names — please confirm
                </p>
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
