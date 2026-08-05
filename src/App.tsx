import { useEffect, useRef, useState } from 'react'
import type { ConversationListItem, Exchange, HistoryEntry, Lang, Mode, SaveStatus, Speaker } from './lib/types'
import { CONFIDENCE_THRESHOLD } from './lib/types'
import {
  createConversation,
  createEscalation,
  deleteConversation as apiDeleteConversation,
  fetchHealth,
  generateConversationTitle,
  getConversation,
  listConversations,
  openEscalationStream,
  patchConversation,
  putConversationExchanges,
  streamTranslate,
} from './lib/api'
import type { Escalation } from './lib/types'
import type { ApiError, EscalationTrigger } from './lib/api'
import { speak, prefetchSpeech, unlockAudio, playHoldCue } from './lib/speech'
import type { TranscriptAudio } from './lib/speech'
import { useAmbient } from './lib/ambient'
import { createPlaybackQueue } from './lib/playback'
import type { PlaybackQueue } from './lib/playback'
import { langName } from './lib/languages'
import {
  requestVisitSummary,
  deliveredTranscript,
  countClinicianTurns,
  MIN_CLINICIAN_TURNS,
} from './lib/handout'
import type { VisitSummary as VisitSummaryData } from './lib/handout'
import { DEFAULT_SPECIALTY } from './lib/specialties'
import Header from './components/Header'
import Sidebar from './components/Sidebar'
import Onboarding from './components/Onboarding'
import EmptyState from './components/EmptyState'
import MessageBubble from './components/MessageBubble'
import SuggestedReplies from './components/SuggestedReplies'
import Composer from './components/Composer'
import VisitSummary from './components/VisitSummary'
import VisitSummaryBar from './components/VisitSummaryBar'
import AmbientBar from './components/AmbientBar'

// Tier A conversation autosave: the whole session is React state only, so persist enough to
// rehydrate it across reloads. Namespaced + versioned so the shape can evolve safely.
const STORAGE_KEY = 'contexta.conversation.v1'
// Records that the PHI-saving consent note has been acknowledged in this browser. Saving
// itself stays per-conversation opt-in — this only suppresses the one-time consent panel.
const SAVE_CONSENT_KEY = 'contexta-save-consent'
const IN_FLIGHT_STATUSES: Exchange['status'][] = ['translating', 'backtranslating', 'verifying']
// Debounce for the opt-in server autosave (longer than the localStorage debounce: a
// network round-trip per keystroke-equivalent change would be wasteful).
const SERVER_SAVE_DEBOUNCE_MS = 1200

// Auto-titling cadence. Exactly two passes per session, never more: regenerating on
// every turn burns tokens and, worse, makes the sidebar entry rename itself under the
// clinician mid-consult. Pass 1 lands early enough to be useful ("Rash follow-up");
// pass 2 waits until the plan has emerged ("Rash follow-up, topical steroid").
const TITLE_MIN_TURNS = 3
const TITLE_REGEN_TURNS = 8
// Long enough that the pass fires once the turn has settled rather than racing the
// autosave PUT, and long enough that a fast exchange doesn't trigger it twice.
const TITLE_DEBOUNCE_MS = 2500

// Client-side fallback for the human-review window: if the server's escalation_timeout
// SSE event is missed (e.g. a dropped stream), the bubble still stops waiting after this
// long. Matches the server default (server/escalations.mjs CONTEXTA_ESCALATION_TIMEOUT_MS).
const ESCALATION_TIMEOUT_MS = 5 * 60 * 1000

interface SavedConversation {
  v: 1
  exchanges: Exchange[]
  partyLang: Record<Speaker, Lang>
  speaker: Speaker
  mode: Mode
  specialty: string
  // Link to a named server-side conversation, so a refresh resumes autosaving to the
  // same record instead of orphaning it. Absent for sessions where saving is off.
  conversationId?: number | null
  savingEnabled?: boolean
}

// Strip non-serializable fields (audio object URLs can't survive a reload) and settle any
// status still mid-flight at save time, so a rehydrated conversation never shows a stuck
// spinner — the interrupted turn becomes a retriable error instead.
function serializeExchange(e: Exchange): Exchange {
  const copy: Exchange = { ...e }
  delete copy.audioUrl
  delete copy.audioStart
  delete copy.audioEnd
  if (IN_FLIGHT_STATUSES.includes(copy.status)) {
    copy.status = 'error'
    if (!copy.error) copy.error = 'Interrupted before completion — resend to retry.'
  }
  // An escalation that was still live (queued/claimed) at save time has no live SSE
  // subscription after a reload, so a persisted spinner would lie. Rehydrate it as a
  // timed-out fallback: the machine translation is revealed and, if the translator
  // resolves later, a fresh stream (re-subscribed on load) still upgrades the bubble.
  if (copy.escalation && (copy.escalation.phase === 'queued' || copy.escalation.phase === 'claimed')) {
    copy.escalation = { ...copy.escalation, phase: 'timed_out' }
  }
  return copy
}

function loadSavedConversation(): SavedConversation | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const data = JSON.parse(raw)
    if (!data || data.v !== 1 || !Array.isArray(data.exchanges)) return null
    return data as SavedConversation
  } catch {
    return null
  }
}

export default function App() {
  // Parsed once on mount; seeds the initial state below so a reload restores the session.
  const [saved] = useState(loadSavedConversation)
  const [exchanges, setExchanges] = useState<Exchange[]>(() => saved?.exchanges ?? [])
  const [speaker, setSpeaker] = useState<Speaker>(() => saved?.speaker ?? 'clinician')
  const [partyLang, setPartyLang] = useState<Record<Speaker, Lang>>(() => saved?.partyLang ?? { clinician: 'en', patient: 'fr' })
  const [mode, setMode] = useState<Mode>(() => saved?.mode ?? 'refined')
  const [autoSwitch, setAutoSwitch] = useState(() => localStorage.getItem('contexta-auto-switch') !== 'false')
  const [draft, setDraft] = useState('')
  // Bumped whenever a flow hands the sentence back for editing (see `discard`). Composer
  // focuses and moves the caret to the end on every change.
  const [draftFocus, setDraftFocus] = useState(0)
  // Translations in flight. A count, not a boolean, because ambient mode now runs turns
  // concurrently: the room does not take it in turns to talk, and making the interpreter do so
  // put every utterance's round trip on the critical path of the next one. `busy` below keeps
  // its old meaning for the things that genuinely need a settled conversation (autosave,
  // handout generation) — it is only the *capture* path that stopped being half-duplex.
  const [pending, setPending] = useState(0)
  const busy = pending > 0
  // Composer-originated sends only. Keeps the send button's double-submit guard without
  // letting an ambient turn lock the keyboard out of a clinician's hands mid-consult.
  const [manualBusy, setManualBusy] = useState(false)
  // Read translations aloud automatically (ambient mode only — tap-to-talk has always been
  // press-to-play). Persisted: a clinician who turned the voice off did not mean "until the
  // next page load", and in a shared room having it come back on unannounced is worse than
  // any convenience it buys.
  const [autoSpeak, setAutoSpeak] = useState(() => localStorage.getItem('contexta-auto-speak') !== 'false')
  // Translations waiting to be read aloud behind the one currently sounding.
  const [speakWaiting, setSpeakWaiting] = useState(0)
  const [healthOk, setHealthOk] = useState<boolean | null>(null)
  const [playingId, setPlayingId] = useState<string | null>(null)
  const [suggestions, setSuggestions] = useState<string[]>([])
  // Transient, non-blocking notice (e.g. a failed escalation request).
  const [notice, setNotice] = useState<string | null>(null)
  // Exchange ids whose human-verified correction just landed — drives a brief highlight
  // on the updated bubble. Cleared a few seconds after resolution.
  const [recentlyResolved, setRecentlyResolved] = useState<Set<string>>(() => new Set())
  // The pre-paint script in index.html already resolved stored/system theme.
  const [dark, setDark] = useState(() => document.documentElement.classList.contains('dark'))
  const [specialty, setSpecialty] = useState(() => saved?.specialty ?? localStorage.getItem('contexta-specialty') ?? DEFAULT_SPECIALTY)
  const [onboarded, setOnboarded] = useState(() => localStorage.getItem('contexta-onboarding-complete') === 'true')

  // --- Printable visit summary (take-home instruction sheet) ---
  // Held here rather than inside VisitSummary so a slow generation survives the modal being
  // closed and reopened, and so the AbortController has an owner that outlives the dialog.
  const [summaryOpen, setSummaryOpen] = useState(false)
  const [summary, setSummary] = useState<VisitSummaryData | null>(null)
  const [summaryLoading, setSummaryLoading] = useState(false)
  const [summaryError, setSummaryError] = useState<string | null>(null)
  const summaryAbortRef = useRef<AbortController | null>(null)

  // --- Named conversation persistence (opt-in server saving) ---
  // Restored from localStorage so a refresh keeps autosaving to the same server record.
  const [conversationId, setConversationId] = useState<number | null>(() => saved?.conversationId ?? null)
  const [savingEnabled, setSavingEnabled] = useState<boolean>(() => (saved?.savingEnabled && saved?.conversationId != null) || false)
  const [saveStatus, setSaveStatus] = useState<SaveStatus>(() =>
    saved?.savingEnabled && saved?.conversationId != null ? 'saved' : 'idle',
  )
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [savedList, setSavedList] = useState<ConversationListItem[]>([])
  const [listLoading, setListLoading] = useState(false)
  const [consentAck, setConsentAck] = useState(() => localStorage.getItem(SAVE_CONSENT_KEY) === 'true')
  const [showConsent, setShowConsent] = useState(false)

  const exchangesRef = useRef(exchanges)
  exchangesRef.current = exchanges
  // Read the live speaker/auto-switch inside async stream callbacks without stale closures.
  const speakerRef = useRef(speaker)
  speakerRef.current = speaker
  const autoSwitchRef = useRef(autoSwitch)
  autoSwitchRef.current = autoSwitch
  // Manual (tap-to-talk / replay) playback only. The ambient read-aloud queue owns its own
  // stop function — see `playbackRef`.
  const stopSpeechRef = useRef<() => void>(() => {})
  // One controller per in-flight turn now that turns overlap. Keyed by exchange id so a
  // per-turn failure aborts only itself, and so reset/open-conversation can abort the lot.
  const abortsRef = useRef(new Map<string, AbortController>())
  const abortAll = () => {
    abortsRef.current.forEach((c) => c.abort())
    abortsRef.current.clear()
  }
  // When each exchange was actually heard by the other person. Read by `onVerdict`, which can
  // now land either side of playback: with the queue in place a flagged turn may still be
  // waiting its turn to be spoken, in which case the right move is to never speak it at all.
  const spokenAtRef = useRef(new Map<string, number>())
  // Per-exchange run counter, so a stream aborted by an edit cannot write over the rerun that
  // replaced it. Keyed by exchange id; see `runTranslation`.
  const runSeqRef = useRef(new Map<string, number>())
  const bottomRef = useRef<HTMLDivElement>(null)
  const prevCountRef = useRef(0)
  const suggestSeqRef = useRef(0) // increments per fetch AND per new exchange, for stale-drop
  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const titleFlashRef = useRef<ReturnType<typeof setInterval> | null>(null)
  // Increments per server autosave so a slow in-flight PUT can't clobber a newer one's status.
  const saveSeqRef = useRef(0)
  // How far the auto-titler has got for the linked conversation:
  //   0 — no title generated yet
  //   1 — the early pass ran; a second pass is still allowed at TITLE_REGEN_TURNS
  //   2 — locked; never regenerate (both passes done, or the clinician renamed it)
  // Client-side scheduling only. The authoritative "manual wins" rule lives in the
  // PATCH guard in server/conversations.mjs, because another tab or a reload would
  // start this ref back at 0.
  const titlePassRef = useRef(0)

  useEffect(() => {
    fetchHealth().then((h) => setHealthOk(h?.ok ?? null))
  }, [])

  // Tier A autosave — debounced so streaming tokens don't thrash localStorage. Once a
  // conversation exists we keep the key current (including clearing to an empty session, so a
  // reload after discard-all doesn't resurrect old turns); reset() removes the key outright.
  useEffect(() => {
    const t = setTimeout(() => {
      try {
        const payload: SavedConversation = {
          v: 1,
          exchanges: exchanges.map(serializeExchange),
          partyLang,
          speaker,
          mode,
          specialty,
          conversationId,
          savingEnabled,
        }
        localStorage.setItem(STORAGE_KEY, JSON.stringify(payload))
      } catch {
        /* quota or serialization failure — non-fatal, the session stays in memory */
      }
    }, 300)
    return () => clearTimeout(t)
  }, [exchanges, partyLang, speaker, mode, specialty, conversationId, savingEnabled])

  // Refresh the saved-conversation list. Fire-and-forget; failures are non-fatal (the
  // sidebar just shows the last-known list). Called on sidebar open + after mutations.
  const refreshList = () => {
    setListLoading(true)
    listConversations()
      .then((list) => setSavedList(list))
      .catch(() => {
        /* keep the last-known list; a persistent failure surfaces via the save indicator */
      })
      .finally(() => setListLoading(false))
  }

  // Opt-in server autosave: once saving is enabled and a record exists, debounce-PUT the
  // full (reload-safe) exchange list on every settled change. Skipped while a turn is
  // in flight (busy) so a transient mid-stream state is never persisted; the effect
  // re-runs and saves once the turn settles. A 404 means the record was purged/deleted
  // elsewhere — unlink locally so we stop trying and the session reverts to unsaved.
  useEffect(() => {
    if (!savingEnabled || conversationId == null || busy) return
    const t = setTimeout(() => {
      const seq = ++saveSeqRef.current
      setSaveStatus('saving')
      putConversationExchanges(conversationId, {
        exchanges: exchangesRef.current.map((e) => ({ id: e.id, data: serializeExchange(e) })),
        updatedLangs: { clinicianLang: partyLang.clinician, patientLang: partyLang.patient },
      })
        .then(() => {
          if (seq !== saveSeqRef.current) return // a newer save superseded this one
          setSaveStatus('saved')
          refreshList()
        })
        .catch((err: ApiError) => {
          if (seq !== saveSeqRef.current) return
          if (err?.status === 404) {
            // The linked record no longer exists — stop autosaving to a dead id.
            setSavingEnabled(false)
            setConversationId(null)
            setSaveStatus('idle')
            showNotice('This saved conversation no longer exists on the server — saving turned off.')
          } else {
            setSaveStatus('error') // next change retries automatically
          }
        })
    }, SERVER_SAVE_DEBOUNCE_MS)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [exchanges, savingEnabled, conversationId, busy, partyLang])

  // Persist conversation-level metadata (mode / specialty) when it changes while saving
  // is on. PUT /exchanges only carries title + languages, so these need a PATCH.
  useEffect(() => {
    if (!savingEnabled || conversationId == null) return
    const t = setTimeout(() => {
      patchConversation(conversationId, { mode, specialty }).catch(() => {
        /* non-fatal: the next PUT still keeps exchanges current */
      })
    }, 800)
    return () => clearTimeout(t)
  }, [mode, specialty, savingEnabled, conversationId])

  // Descriptive session titles.
  //
  // The title written at creation is a placeholder — the opening line of the visit, or
  // nothing at all if saving was switched on before anyone spoke — which is useless for
  // finding a visit weeks later. Once there is enough conversation, generate a short
  // clinical title from the delivered turns and PATCH it in.
  //
  // Gated on saving: there is no point titling a session that will never reach the
  // sidebar, and it keeps transcript text off the wire entirely for clinicians who
  // declined saving. Gated on !busy so a mid-stream turn is never summarised.
  //
  // Deliberately its own effect. The autosave PUT omits `title` on purpose; folding
  // this into it would re-send a title on every save and re-open the clobber risk the
  // server-side provenance guard exists to close. Folding it into the metadata PATCH
  // above would fire it on every mode toggle.
  useEffect(() => {
    if (!savingEnabled || conversationId == null || busy) return
    // Only turns that actually reached the other person describe the visit.
    const delivered = exchanges.filter((e) => DELIVERED.includes(e.status))
    const count = delivered.length
    if (count < TITLE_MIN_TURNS) return
    if (titlePassRef.current >= 2) return // locked: both passes done, or renamed by hand
    if (titlePassRef.current >= 1 && count < TITLE_REGEN_TURNS) return // waiting for pass 2

    const id = conversationId
    const t = setTimeout(() => {
      const history: HistoryEntry[] = delivered
        .slice(-8)
        .map((e) => ({ speaker: e.speaker, lang: e.sourceLang, text: e.original }))
      // Clinician's language: the sidebar is their own list, whoever the patient is.
      generateConversationTitle({ history, lang: partyLang.clinician })
        .then((title) => {
          // Null means "not enough to go on" or a tripped PHI guard — leave the
          // placeholder alone and let a later pass try again.
          if (!title) return
          titlePassRef.current = count >= TITLE_REGEN_TURNS ? 2 : 1
          return patchConversation(id, { title, titleSource: 'auto' }).then(() => refreshList())
        })
        .catch((err) => {
          // Silent by design, exactly like /api/suggest: a title is cosmetic. It must
          // never surface an error, and it must never interfere with saving. Note the
          // PATCH also returns 200 (unchanged) when the server refuses to overwrite a
          // manual rename, so that ordinary outcome doesn't land here either.
          console.warn('[title]', err)
        })
    }, TITLE_DEBOUNCE_MS)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [exchanges, savingEnabled, conversationId, busy, partyLang.clinician])

  // Warn before leaving while a turn is still mid-flight (unverified / unsaved-in-full).
  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (exchangesRef.current.some((x) => IN_FLIGHT_STATUSES.includes(x.status))) {
        e.preventDefault()
        e.returnValue = ''
      }
    }
    window.addEventListener('beforeunload', handler)
    return () => window.removeEventListener('beforeunload', handler)
  }, [])

  // Warm the TTS cache for delivered translations so tapping play is instant. Fire-and-forget;
  // prefetchSpeech dedupes against its cache/in-flight set and swallows all errors.
  useEffect(() => {
    for (const e of exchanges) {
      if (DELIVERED.includes(e.status) && e.translation) prefetchSpeech(e.translation, e.targetLang)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [exchanges])

  // Scroll only when a message is added — not on every streamed token, so the
  // clinician can scroll back through history while a translation is in flight.
  useEffect(() => {
    if (exchanges.length > prevCountRef.current) {
      bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
    }
    prevCountRef.current = exchanges.length
  }, [exchanges.length])

  const otherOf = (s: Speaker): Speaker => (s === 'clinician' ? 'patient' : 'clinician')

  // Auto-alternate: after a turn from `sender` settles, hand the floor to the other party —
  // but only if the user hasn't already moved the active speaker off `sender`, so we never
  // fight a manual switch made while the message was in flight.
  const maybeAutoSwitch = (sender: Speaker) => {
    if (autoSwitchRef.current && speakerRef.current === sender) setSpeaker(otherOf(sender))
  }

  // --- Read-aloud queue ---
  //
  // Serializes playback while translation stays concurrent (see `lib/playback.ts` for why
  // those two are separate problems). Created once and held in a ref: it owns a live audio
  // element and the VAD's output gate, neither of which survives being rebuilt on a render.
  // Every handler here is a state setter or a ref, so there are no stale closures to worry
  // about despite the queue never being re-created.
  const playbackRef = useRef<PlaybackQueue | null>(null)
  if (!playbackRef.current) {
    playbackRef.current = createPlaybackQueue({
      onPlay: (id) => {
        // `spokenAt` is recorded HERE, when the clip becomes audible — not when the
        // translation arrived. Under a queue those are different moments, and the field means
        // "the patient has heard this", which is a claim only playback can make.
        const at = Date.now()
        spokenAtRef.current.set(id, at)
        setPlayingId(id)
        setExchanges((prev) => prev.map((e) => (e.id === id ? { ...e, spokenAt: at } : e)))
      },
      onEnd: (id) => setPlayingId((cur) => (cur === id ? null : cur)),
      onWaitingChange: setSpeakWaiting,
    })
  }
  const playback = playbackRef.current

  // --- Hands-free ambient capture ---
  //
  // Opt-in. Tap-to-talk stays the default and the fallback, because a clinician who has
  // just discovered the VAD mis-segments their accent needs a control that always works.
  //
  // Utterances are taken as they arrive — there is no longer a busy check to bounce them off.
  // Each one starts its own translation immediately; ordering is preserved where it is
  // audible (the read-aloud queue) rather than by throttling the pipeline.
  const ambient = useAmbient({
    clinicianLang: partyLang.clinician,
    patientLang: partyLang.patient,
    expectedSpeaker: speaker,
    onUtterance: (u) => {
      // Pass the attributed languages explicitly rather than letting submit() read
      // partyLang: langid may have re-routed this turn to the other speaker, and the
      // override arguments are what keep the source language matched to the audio.
      void submit(u.text, u.speaker, u.lang, partyLang[otherOf(u.speaker)], u.audio)
    },
  })
  const ambientActiveRef = useRef(ambient.active)
  ambientActiveRef.current = ambient.active
  const autoSpeakRef = useRef(autoSpeak)
  autoSpeakRef.current = autoSpeak

  // Silence the room now: drop the backlog and cut the clip that is sounding. Auto-read stays
  // on — this is the "not that, not now" control, not the "stop talking to my patient" one.
  const stopSpeaking = () => {
    playback.stopAll()
    setPlayingId(null)
  }

  // Turn auto-read off/on. Turning it off stops what is already playing: a toggle that
  // silences future turns while the current one keeps talking reads as broken, and the
  // clinician pressing it usually wants the voice to stop *now*.
  const toggleAutoSpeak = () => {
    setAutoSpeak((prev) => {
      const next = !prev
      localStorage.setItem('contexta-auto-speak', next ? 'true' : 'false')
      if (!next) {
        playback.stopAll()
        setPlayingId(null)
      }
      return next
    })
  }

  const patch = (id: string, updates: Partial<Exchange>) =>
    setExchanges((prev) => prev.map((e) => (e.id === id ? { ...e, ...updates } : e)))

  // Never let an error downgrade a settled or gated exchange: a low-scoring
  // translation must stay blurred behind its confirmation card even if the
  // connection drops afterwards.
  const SETTLED: Exchange['status'][] = ['auto', 'confirmed', 'needs_confirmation', 'rejected', 'escalated', 'human_verified']

  // Exchanges whose translation actually reached the other person (context, suggestions).
  const DELIVERED: Exchange['status'][] = ['auto', 'confirmed', 'human_verified']
  // What counts as conversation context for a *new* turn. Wider than DELIVERED on purpose:
  // with turns running concurrently, the sentence immediately before this one is usually
  // still mid-pipeline, and translating a reply without the question it answers is exactly
  // the ambiguity the context window exists to resolve. An in-flight turn was still really
  // said in the room. Turns that were rejected, gated or errored are still excluded — those
  // are the ones that did *not* reach the other person.
  const CONTEXTABLE: Exchange['status'][] = [...DELIVERED, 'translating', 'backtranslating', 'verifying']
  const patchError = (id: string, message: string) =>
    setExchanges((prev) =>
      prev.map((e) => (e.id === id && !SETTLED.includes(e.status) ? { ...e, status: 'error', error: message } : e)),
    )

  async function submit(
    text: string,
    asSpeaker: Speaker,
    srcOverride?: Lang,
    tgtOverride?: Lang,
    audio?: TranscriptAudio,
    opts?: { manual?: boolean },
  ) {
    const trimmed = text.trim()
    if (!trimmed) return
    if (opts?.manual && manualBusy) return // double-tap on Send, not a concurrency guard
    const srcLang = srcOverride ?? partyLang[asSpeaker]
    const tgtLang = tgtOverride ?? partyLang[otherOf(asSpeaker)]
    const id = crypto.randomUUID()

    setExchanges((prev) => [
      ...prev,
      {
        id,
        speaker: asSpeaker,
        sourceLang: srcLang,
        targetLang: tgtLang,
        original: trimmed,
        translation: '',
        backTranslation: '',
        score: null,
        issues: [],
        summary: '',
        anchors: [],
        status: 'translating',
        mode,
        timestamp: Date.now(),
        ...(audio && { audioUrl: audio.audioUrl, audioStart: audio.audioStart, audioEnd: audio.audioEnd }),
      },
    ])
    setDraft('')
    await runTranslation({ id, text: trimmed, asSpeaker, srcLang, tgtLang, manual: opts?.manual })
  }

  /**
   * Run the verification pipeline for an exchange that already exists in the transcript.
   *
   * Split out of `submit` so a re-translation (an edited original) drives the identical
   * chain in the identical order, in place. The alternative — re-submitting as a new turn —
   * would move the corrected sentence to the bottom of the conversation, away from the
   * exchange it replies to.
   */
  async function runTranslation(args: {
    id: string
    text: string
    asSpeaker: Speaker
    srcLang: Lang
    tgtLang: Lang
    manual?: boolean
  }) {
    const { id, text: trimmed, asSpeaker, srcLang, tgtLang } = args
    // Context is what came BEFORE this turn, by position rather than by recency. For a fresh
    // submit the exchange is not in the ref yet (state has not committed), so this is the
    // whole list — which is the same thing. For an edited turn deep in the transcript it is
    // the difference between translating a reply in its actual context and translating it
    // against a conversation that had not happened yet.
    const list = exchangesRef.current
    const idx = list.findIndex((e) => e.id === id)
    const context = (idx >= 0 ? list.slice(0, idx) : list)
      .filter((e) => CONTEXTABLE.includes(e.status))
      .slice(-6)
      .map((e) => ({ speaker: e.speaker, sourceLang: e.sourceLang, original: e.original }))

    setPending((n) => n + 1)
    if (args.manual) setManualBusy(true)
    setSuggestions([])
    suggestSeqRef.current++
    const ctrl = new AbortController()
    abortsRef.current.set(id, ctrl)
    // Run generation for this exchange id. An edit restarts an id that may still have a
    // stream attached to it, and `abort()` does not retract callbacks already scheduled — so
    // without this, a dying run could write its stale translation over the new one's.
    const seq = (runSeqRef.current.get(id) ?? 0) + 1
    runSeqRef.current.set(id, seq)
    const live = () => runSeqRef.current.get(id) === seq
    const patchLive = (updates: Partial<Exchange>) => {
      if (live()) patch(id, updates)
    }
    // Claim this turn's place in the read-aloud order NOW, while we still know where it
    // belongs. Reserving at submit time rather than when the translation lands is what keeps
    // the room in sequence when a later, shorter turn translates first — see playback.ts.
    const willSpeak = ambientActiveRef.current && autoSpeakRef.current
    if (willSpeak) playback.reserve(id)
    try {
      await streamTranslate(
        { id, text: trimmed, sourceLang: srcLang, targetLang: tgtLang, mode, context, specialty },
        {
          onAnchors: (anchors) => patchLive({ anchors }),
          onEnrichment: (enrichment) => patchLive({ enrichment }),
          onDelta: (t) => {
            if (!live()) return
            setExchanges((prev) => prev.map((e) => (e.id === id ? { ...e, translation: e.translation + t } : e)))
          },
          onTranslation: (t) => {
            if (!live()) return
            patchLive({ translation: t, status: 'backtranslating' })
            // Hand the finished forward pass to the queue — do NOT wait for the verdict.
            //
            // The clinician's objection to tap-to-talk was latency ("it just needs to be
            // FAST"), and holding every utterance until back-translation and judging finish
            // would put the whole verification chain on the critical path of a live
            // conversation. So verification lands *behind* the audio: if it comes back under
            // threshold, onVerdict sounds a caution and the bubble says plainly that the
            // patient already heard it (Exchange.spokenAt).
            //
            // What the queue changes is that "behind the audio" is no longer guaranteed. A
            // turn queued behind a long one may still be unspoken when its verdict arrives,
            // and onVerdict takes the better option in that case: cancel it and let the
            // confirmation gate do its job. Speaking first is a latency trade-off we accept,
            // not one we go looking for.
            if (!willSpeak || !t.trim()) return
            playback.fill(id, t, tgtLang)
          },
          onStage: (stage) => patchLive({ status: stage }),
          onBackTranslation: (t) => patchLive({ backTranslation: t }),
          onRouting: (routing) => patchLive({ routing }),
          onMedications: (medications) => patchLive({ medications }),
          onVerdict: (v) => {
            if (!live()) return
            const delivered = v.score !== null && v.score >= CONFIDENCE_THRESHOLD
            patchLive({
              score: v.score,
              issues: v.issues,
              summary: v.summary,
              status: delivered ? 'auto' : 'needs_confirmation',
            })
            if (delivered) {
              void fetchSuggestions(otherOf(asSpeaker))
              maybeAutoSwitch(asSpeaker)
            } else if (spokenAtRef.current.has(id)) {
              // Already out of the speaker and now flagged. The clinician may be looking at
              // the patient rather than the screen, so the first signal has to be audible —
              // a silent badge on a bubble nobody is watching is not a warning.
              playHoldCue()
            } else {
              // Flagged while still queued: the patient has not heard it, so don't say it.
              // The bubble is already blurred behind its confirmation card and the clinician
              // can release it from there — the same path a tap-to-talk turn takes.
              playback.cancel(id)
            }
          },
          onError: (message) => {
            if (!live()) return
            patchError(id, message)
            playback.cancel(id)
          },
        },
        ctrl.signal,
      )
    } catch (err) {
      if (!ctrl.signal.aborted && live()) {
        patchError(id, err instanceof Error ? err.message : 'Translation failed.')
      }
      // A turn that failed or was aborted must never keep the read-aloud queue waiting on a
      // translation that is not coming. Unless it was aborted *by an edit*, in which case the
      // slot now belongs to the replacement run and cancelling it would silence that instead.
      if (live()) playback.cancel(id)
    } finally {
      // Only clear the slot if it is still ours: an edit that restarted this exchange has
      // already replaced the controller, and deleting it here would leave that newer run
      // unabortable.
      if (abortsRef.current.get(id) === ctrl) abortsRef.current.delete(id)
      setPending((n) => Math.max(0, n - 1))
      if (args.manual) setManualBusy(false)
    }
  }

  async function fetchSuggestions(forSpeaker: Speaker) {
    const lang = partyLang[forSpeaker]
    const seq = ++suggestSeqRef.current
    const history: HistoryEntry[] = exchangesRef.current
      .filter((e) => DELIVERED.includes(e.status))
      .slice(-8)
      .map((e) => ({ speaker: e.speaker, lang: e.sourceLang, text: e.original }))
    try {
      const res = await fetch('/api/suggest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ history, forSpeaker, lang }),
      })
      if (!res.ok) throw new Error(`Suggest failed (${res.status})`)
      const data = await res.json()
      if (seq !== suggestSeqRef.current) return // stale: newer fetch or new exchange won
      setSuggestions(Array.isArray(data.suggestions) ? data.suggestions.slice(0, 3) : [])
    } catch (err) {
      if (seq === suggestSeqRef.current) setSuggestions([])
      console.warn('[suggest]', err) // silent per spec: warn only, no UI error
    }
  }

  const showNotice = (message: string) => {
    setNotice(message)
    if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current)
    noticeTimerRef.current = setTimeout(() => setNotice(null), 6000)
  }

  // Flash the document title until the tab regains focus, so a translator's correction
  // isn't missed when the clinician has switched away. No-op if the tab is already
  // visible or a flash is already running.
  const flashTitle = (msg: string) => {
    if (!document.hidden || titleFlashRef.current) return
    const original = document.title
    let on = false
    titleFlashRef.current = setInterval(() => {
      document.title = on ? original : msg
      on = !on
    }, 1000)
    const stop = () => {
      if (titleFlashRef.current) {
        clearInterval(titleFlashRef.current)
        titleFlashRef.current = null
      }
      document.title = original
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('focus', stop)
    }
    const onVisible = () => {
      if (!document.hidden) stop()
    }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('focus', stop)
  }

  const escalate = async (id: string, trigger: EscalationTrigger[]) => {
    const ex = exchangesRef.current.find((e) => e.id === id)
    if (!ex || ex.status === 'escalated' || ex.status === 'human_verified') return
    try {
      const esc = await createEscalation(ex, trigger)
      patch(id, {
        status: 'escalated',
        escalation: {
          id: esc.id,
          phase: 'queued',
          position: esc.position ?? null,
          translatorsOnline: esc.translatorsOnline ?? 0,
          claimedByName: esc.claimedByName ?? null,
          escalatedAt: Date.now(),
        },
      })
      // Honest UX: don't imply someone is working the queue when nobody is online.
      if ((esc.translatorsOnline ?? 0) === 0) {
        showNotice('No translator online right now — your request is queued and the machine translation remains available.')
      }
    } catch (err) {
      // Non-blocking: the exchange keeps its previous state and the chat stays usable.
      showNotice(err instanceof Error ? err.message : 'Could not request a human translator.')
    }
  }

  // Match a stream escalation object to the local exchange it belongs to: by escalation
  // id (always present, and the only key on the timeout event) or by exchange id.
  const escalationMatches = (e: Exchange, esc: Pick<Escalation, 'id'> & { exchange?: { id?: string } }) =>
    e.escalation?.id === esc.id || (!!esc.exchange?.id && e.id === esc.exchange.id)

  // Listen for human-translator progress while any exchange is out for review. Stays
  // subscribed through the timed_out phase (status remains 'escalated') so a late
  // resolution still upgrades the bubble.
  const hasEscalated = exchanges.some((e) => e.status === 'escalated')
  useEffect(() => {
    if (!hasEscalated) return
    return openEscalationStream({
      onClaimed: (esc) =>
        setExchanges((prev) =>
          prev.map((e) =>
            e.status === 'escalated' && escalationMatches(e, esc) && e.escalation
              ? {
                  ...e,
                  escalation: {
                    ...e.escalation,
                    phase: 'claimed',
                    claimedByName: esc.claimedByName ?? e.escalation.claimedByName ?? null,
                    translatorsOnline: esc.translatorsOnline ?? e.escalation.translatorsOnline,
                  },
                }
              : e,
          ),
        ),
      onReleased: (esc) =>
        setExchanges((prev) =>
          prev.map((e) =>
            e.status === 'escalated' && escalationMatches(e, esc) && e.escalation
              ? {
                  ...e,
                  escalation: {
                    ...e.escalation,
                    phase: 'queued',
                    claimedByName: null,
                    position: esc.position ?? e.escalation.position,
                    translatorsOnline: esc.translatorsOnline ?? e.escalation.translatorsOnline,
                  },
                }
              : e,
          ),
        ),
      onTimeout: ({ id }) =>
        setExchanges((prev) =>
          prev.map((e) =>
            e.status === 'escalated' && e.escalation?.id === id && e.escalation.phase !== 'resolved'
              ? { ...e, escalation: { ...e.escalation, phase: 'timed_out' } }
              : e,
          ),
        ),
      onResolved: (esc) => {
        const target = exchangesRef.current.find((e) => e.status === 'escalated' && escalationMatches(e, esc))
        if (!target) return
        setExchanges((prev) =>
          prev.map((e) =>
            e.id === target.id
              ? {
                  ...e,
                  humanCorrection: esc.correctedTranslation ?? e.translation,
                  translation: esc.correctedTranslation ?? e.translation,
                  status: 'human_verified',
                  escalation: {
                    id: esc.id,
                    ...e.escalation,
                    phase: 'resolved',
                    claimedByName: esc.claimedByName ?? e.escalation?.claimedByName ?? null,
                  },
                }
              : e,
          ),
        )
        // Minimal, honest notification: brief highlight on the bubble + a title flash
        // when the tab is hidden. (The existing notice pattern is error-styled, so it's
        // not reused for this positive event.)
        setRecentlyResolved((s) => new Set(s).add(target.id))
        setTimeout(
          () =>
            setRecentlyResolved((s) => {
              const n = new Set(s)
              n.delete(target.id)
              return n
            }),
          5000,
        )
        flashTitle('✓ Translation reviewed — Contexta')
      },
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasEscalated])

  // Belt-and-suspenders client timeout: if the server's escalation_timeout SSE is missed,
  // stop the queued waiting state locally after the same window. Mirrors the server, which
  // only sweeps still-open (queued) rows — a claimed review is left to finish.
  useEffect(() => {
    if (!hasEscalated) return
    const sweep = () => {
      const now = Date.now()
      setExchanges((prev) => {
        let changed = false
        const next = prev.map((e) => {
          if (
            e.status === 'escalated' &&
            e.escalation?.phase === 'queued' &&
            e.escalation.escalatedAt &&
            now - e.escalation.escalatedAt >= ESCALATION_TIMEOUT_MS
          ) {
            changed = true
            return { ...e, escalation: { ...e.escalation, phase: 'timed_out' as const } }
          }
          return e
        })
        return changed ? next : prev
      })
    }
    const t = setInterval(sweep, 15000)
    sweep()
    return () => clearInterval(t)
  }, [hasEscalated])

  const confirm = (id: string) => {
    patch(id, { status: 'confirmed' })
    const ex = exchangesRef.current.find((e) => e.id === id)
    if (ex) {
      void fetchSuggestions(otherOf(ex.speaker))
      maybeAutoSwitch(ex.speaker)
    }
    fetch('/api/exchange-action', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, action: 'confirmed' }),
    }).catch((err) => console.warn('[audit]', err))
  }

  const discard = (id: string) => {
    const ex = exchangesRef.current.find((e) => e.id === id)
    if (!ex) return
    patch(id, { status: 'rejected' })
    setSpeaker(ex.speaker)
    setPartyLang((pl) => ({ ...pl, [ex.speaker]: ex.sourceLang, [otherOf(ex.speaker)]: ex.targetLang }))
    setDraft(ex.original)
    // The whole point of the rephrase path: the clinician gets their sentence back with the
    // caret already in it, rather than a restored draft they still have to go and click.
    setDraftFocus((n) => n + 1)
    setSuggestions([])
    suggestSeqRef.current++
    fetch('/api/exchange-action', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, action: 'rejected' }),
    }).catch((err) => console.warn('[audit]', err))
  }

  // Re-run a failed turn where it stands. It used to be removed and re-submitted, which sent
  // the retried sentence to the bottom of the transcript away from the turn it answered; now
  // that the pipeline can run against an existing exchange there is no reason to move it.
  const retry = (id: string) => {
    const ex = exchangesRef.current.find((e) => e.id === id)
    if (!ex) return
    playback.cancel(id)
    setExchanges((prev) =>
      prev.map((e) => (e.id === id ? { ...e, status: 'translating', error: undefined, translation: '' } : e)),
    )
    setSuggestions([])
    suggestSeqRef.current++
    void runTranslation({ id, text: ex.original, asSpeaker: ex.speaker, srcLang: ex.sourceLang, tgtLang: ex.targetLang })
  }

  /**
   * Correct what a turn says it captured, and re-run the whole chain on it in place.
   *
   * The case this exists for is the common one in ambient mode: the transcription came back
   * slightly wrong — a drug name, a number, a negation — and the clinician can see it on
   * screen. Retyping it as a new turn works, but it lands at the bottom of the conversation
   * detached from what it was answering, and leaves the wrong version sitting in the
   * transcript looking authoritative.
   *
   * What is deliberately preserved: the exchange's position, its timestamp, its source audio
   * clip, and (in `editedFrom`) the text it replaced. An edit corrects the record; it does
   * not rewrite it. The verdict, score, back-translation and any human escalation are all
   * cleared, because none of them were ever about this sentence.
   */
  const editExchange = (id: string, text: string) => {
    const trimmed = text.trim()
    const ex = exchangesRef.current.find((e) => e.id === id)
    if (!ex || !trimmed || trimmed === ex.original) return

    // Stop the old version dead: its stream, its place in the read-aloud queue, and the clip
    // if it happens to be the one sounding right now. Speaking a translation of text the
    // clinician has just told us is wrong is the one outcome to rule out first.
    abortsRef.current.get(id)?.abort()
    abortsRef.current.delete(id)
    playback.cancel(id)
    spokenAtRef.current.delete(id)
    if (playingId === id) {
      stopSpeechRef.current()
      setPlayingId(null)
    }

    setExchanges((prev) =>
      prev.map((e) =>
        e.id === id
          ? {
              ...e,
              original: trimmed,
              // Set once. A second edit still points at what the microphone first heard,
              // which is the version worth keeping — the intermediate typo is not.
              editedFrom: e.editedFrom ?? e.original,
              translation: '',
              backTranslation: '',
              score: null,
              issues: [],
              summary: '',
              anchors: [],
              status: 'translating',
              error: undefined,
              spokenAt: undefined,
              routing: undefined,
              medications: undefined,
              enrichment: undefined,
              escalation: undefined,
            }
          : e,
      ),
    )

    void runTranslation({ id, text: trimmed, asSpeaker: ex.speaker, srcLang: ex.sourceLang, tgtLang: ex.targetLang })
  }

  // Manual play/pause on a bubble. Takes precedence over the automatic queue: pressing play
  // on one turn while another is being read is an explicit instruction about what should be
  // audible right now, and two voices at once is the one outcome nothing here may produce.
  const togglePlay = (ex: Exchange) => {
    const wasPlaying = playingId === ex.id
    playback.stopAll()
    stopSpeechRef.current()
    if (wasPlaying) {
      setPlayingId(null)
      return
    }
    setPlayingId(ex.id)
    stopSpeechRef.current = speak(ex.translation, ex.targetLang, () =>
      setPlayingId((cur) => (cur === ex.id ? null : cur)),
    )
  }

  // Correct a translation the patient already heard.
  //
  // Deliberately hands the floor back to the clinician instead of speaking a canned apology.
  // A per-language table of retraction sentences would be eleven translations that never went
  // through the verification chain — shipped inside the one product whose entire claim is that
  // nothing reaches a patient unverified. Whatever the clinician says here instead gets
  // translated, back-translated and judged like any other turn, and lands in the transcript,
  // which is where a correction belongs.
  const retract = (ex: Exchange) => {
    // Everything queued behind the mistake goes too. The clinician is interrupting the
    // consultation to correct something the patient just heard; continuing to read out the
    // next translations over that is indefensible.
    playback.stopAll()
    stopSpeechRef.current()
    setPlayingId(null)
    setSpeaker('clinician')
    showNotice(
      `The patient heard this in ${langName(ex.targetLang)}. Say the correction and it will be translated and verified.`,
    )
  }

  // Role-anchored language selects with a source≠target collision guard: picking a language
  // already held by the other role swaps the two rather than colliding.
  const onClinicianLangChange = (l: Lang) =>
    setPartyLang((pl) => (l === pl.patient ? { clinician: l, patient: pl.clinician } : { ...pl, clinician: l }))
  const onPatientLangChange = (l: Lang) =>
    setPartyLang((pl) => (l === pl.clinician ? { patient: l, clinician: pl.patient } : { ...pl, patient: l }))
  const onSwap = () => setPartyLang((pl) => ({ clinician: pl.patient, patient: pl.clinician }))

  const pickSuggestion = (text: string) => {
    const last = [...exchangesRef.current].reverse().find((e) => DELIVERED.includes(e.status))
    const replyParty: Speaker = last ? otherOf(last.speaker) : speaker
    setSpeaker(replyParty)
    setDraft(text)
  }

  const toggleTheme = () => {
    const next = !dark
    setDark(next)
    document.documentElement.classList.toggle('dark', next)
    localStorage.setItem('contexta-theme', next ? 'dark' : 'light')
  }

  const toggleAutoSwitch = () => {
    setAutoSwitch((prev) => {
      const next = !prev
      localStorage.setItem('contexta-auto-switch', next ? 'true' : 'false')
      return next
    })
  }

  const changeSpecialty = (value: string) => {
    setSpecialty(value)
    localStorage.setItem('contexta-specialty', value)
  }

  const completeOnboarding = (value: string) => {
    changeSpecialty(value)
    localStorage.setItem('contexta-onboarding-complete', 'true')
    setOnboarded(true)
  }

  // --- Named conversation persistence: handlers ---

  // True when the on-screen session is already being persisted to a server record.
  const currentIsSaved = savingEnabled && conversationId != null
  // Guard before discarding on-screen work: only prompt when there is content that is
  // NOT already saved to the server (a saved conversation is safe to leave).
  const confirmDiscardIfNeeded = (): boolean => {
    if (exchanges.length > 0 && !currentIsSaved) {
      return window.confirm('The current conversation is not saved. Discard it?')
    }
    return true
  }

  // Build the printable take-home sheet. Slow by construction — every extracted line is
  // independently back-translated and judged, ~15-30s — so it owns an AbortController:
  // cancelling stops the work rather than leaving it running unseen, and the server aborts
  // with us because it watches for the client disconnect.
  //
  // Reads exchangesRef rather than `exchanges` so a turn landing mid-request can't produce
  // a sheet built from a transcript the clinician never saw.
  const generateSummary = async () => {
    summaryAbortRef.current?.abort()
    const controller = new AbortController()
    summaryAbortRef.current = controller
    setSummary(null)
    setSummaryError(null)
    setSummaryLoading(true)
    setSummaryOpen(true)
    try {
      const data = await requestVisitSummary(
        {
          transcript: deliveredTranscript(exchangesRef.current),
          clinicianLang: partyLang.clinician,
          patientLang: partyLang.patient,
          specialty,
        },
        controller.signal,
      )
      if (controller.signal.aborted) return
      setSummary(data)
    } catch (err) {
      // An abort is a user action, not a failure — never show it as an error.
      if (controller.signal.aborted) return
      setSummaryError(err instanceof Error ? err.message : 'Could not build the visit summary.')
    } finally {
      // Only the newest request owns the loading flag. A superseded one clearing it would
      // make the dialog look finished while its replacement is still working.
      if (summaryAbortRef.current === controller) {
        summaryAbortRef.current = null
        setSummaryLoading(false)
      }
    }
  }

  const cancelSummary = () => {
    summaryAbortRef.current?.abort()
    summaryAbortRef.current = null
    setSummaryLoading(false)
  }

  // Closing cancels: there is no background use for a sheet nobody is looking at, and
  // leaving it in flight would keep billing model calls for a dismissed dialog.
  const closeSummary = () => {
    cancelSummary()
    setSummaryOpen(false)
  }

  // Interim title from the first non-empty original text — deliberately null, never a
  // timestamp, when nobody has spoken yet.
  //
  // This used to fall back to `new Date().toLocaleString()`, which meant enabling
  // saving before the first word permanently stamped the conversation with a date
  // string that no later pass would replace. A null title is strictly better: the
  // sidebar falls back to the SQL-computed preview and then to "Untitled
  // conversation", and the auto-titler backfills a real one a few turns in. `normStr`
  // on the server maps null straight through to a NULL column.
  const defaultTitle = (): string | null => {
    const first = exchangesRef.current.find((e) => e.original?.trim())
    return first ? first.original.trim().slice(0, 60) : null
  }

  // Create the server record and link this session to it. The autosave effect then
  // PUTs the current exchanges on the next tick.
  const enableSaving = async () => {
    if (currentIsSaved) return
    setSaveStatus('saving')
    try {
      const conv = await createConversation({
        title: defaultTitle(),
        clinicianLang: partyLang.clinician,
        patientLang: partyLang.patient,
        specialty,
        mode,
        // The interim title is a placeholder, so mark it replaceable.
        titleSource: 'auto',
      })
      setConversationId(conv.id)
      setSavingEnabled(true)
      setSaveStatus('saved')
      // A brand-new record carries only the placeholder title, so both auto-titling
      // passes are available — even if this session previously linked to a record that
      // was deleted out from under it.
      titlePassRef.current = 0
      refreshList()
    } catch (err) {
      setSaveStatus('error')
      showNotice(err instanceof Error ? err.message : 'Could not enable saving.')
    }
  }

  // Save affordance click: PHI consent gate on first use per browser.
  const requestSave = () => {
    if (currentIsSaved) return
    if (!consentAck) {
      setSidebarOpen(true)
      setShowConsent(true)
      return
    }
    void enableSaving()
  }
  const confirmConsent = () => {
    localStorage.setItem(SAVE_CONSENT_KEY, 'true')
    setConsentAck(true)
    setShowConsent(false)
    void enableSaving()
  }
  const dismissConsent = () => setShowConsent(false)

  const toggleSidebar = () => {
    setSidebarOpen((prev) => {
      const next = !prev
      if (next) refreshList()
      return next
    })
  }

  // Open a saved conversation: restore exchanges + language pair + specialty + mode, and
  // link the session so further edits autosave to that record.
  const openConversation = async (id: number) => {
    if (id === conversationId) {
      setSidebarOpen(false)
      return
    }
    if (!confirmDiscardIfNeeded()) return
    try {
      const conv = await getConversation(id)
      abortAll()
      playback.stopAll()
      stopSpeechRef.current()
      spokenAtRef.current.clear()
      setPlayingId(null)
      exchangesRef.current.forEach((e) => e.audioUrl && URL.revokeObjectURL(e.audioUrl))
      setExchanges(conv.exchanges)
      setPartyLang({ clinician: conv.clinicianLang, patient: conv.patientLang })
      if (conv.specialty) changeSpecialty(conv.specialty)
      if (conv.mode) setMode(conv.mode)
      setConversationId(conv.id)
      setSavingEnabled(true)
      setSaveStatus('saved')
      // A conversation the clinician already named is locked against regeneration; one
      // still carrying an auto title gets its remaining (second) pass as it grows.
      titlePassRef.current = conv.titleSource === 'manual' ? 2 : 1
      setDraft('')
      setSuggestions([])
      suggestSeqRef.current++
      setSidebarOpen(false)
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not open that conversation.')
    }
  }

  const renameConversation = async (id: number, title: string) => {
    try {
      // No titleSource: the server reads an unlabelled title as 'manual', which is
      // what a rename is. That both records the provenance and permanently blocks the
      // auto-titler on the server side; locking the ref just stops us wasting a model
      // call on a PATCH the server would now refuse.
      await patchConversation(id, { title })
      if (id === conversationId) titlePassRef.current = 2
      refreshList()
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not rename conversation.')
    }
  }

  const deleteConversation = async (id: number) => {
    try {
      await apiDeleteConversation(id)
      // Deleting the active conversation unlinks the session (its exchanges stay on screen
      // but saving turns off — no further PUTs to a dead id).
      if (id === conversationId) {
        setConversationId(null)
        setSavingEnabled(false)
        setSaveStatus('idle')
      }
      refreshList()
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not delete conversation.')
    }
  }

  const reset = () => {
    if (exchanges.length && !currentIsSaved && !window.confirm('End this session and clear the conversation?')) return
    abortAll()
    playback.stopAll()
    stopSpeechRef.current()
    spokenAtRef.current.clear()
    setPlayingId(null)
    // Release any in-memory audio clips attached to recorded exchanges.
    exchangesRef.current.forEach((e) => e.audioUrl && URL.revokeObjectURL(e.audioUrl))
    setExchanges([])
    setDraft('')
    setSuggestions([])
    suggestSeqRef.current++
    // Unlink from any server record: a fresh session starts unsaved (opt-in again).
    setConversationId(null)
    setSavingEnabled(false)
    setSaveStatus('idle')
    // Fresh session: both auto-titling passes are available again.
    titlePassRef.current = 0
    try {
      localStorage.removeItem(STORAGE_KEY)
    } catch {
      /* ignore */
    }
  }

  // "New conversation" from the sidebar behaves like reset, then closes the drawer.
  const newConversation = () => {
    reset()
    setShowConsent(false)
    setSidebarOpen(false)
  }

  // Handout gating. `deliveredTranscript` applies the same visibility rule the bubbles do,
  // so the sheet can only ever be built from turns the patient actually received — and the
  // count driving the button comes from that same list, so the two can't disagree.
  const summaryTranscript = deliveredTranscript(exchanges)
  const summaryTurns = countClinicianTurns(summaryTranscript)
  // The endpoint 400s on a same-language pair, so gate it here and say why rather than
  // letting the clinician press a button that can only fail.
  const summarySameLang = partyLang.clinician === partyLang.patient

  return (
    <div className="flex h-full flex-col">
      {!onboarded && <Onboarding onComplete={completeOnboarding} />}
      <Header
        mode={mode}
        onModeChange={setMode}
        onReset={reset}
        dark={dark}
        onToggleTheme={toggleTheme}
        healthOk={healthOk}
        clinicianLang={partyLang.clinician}
        patientLang={partyLang.patient}
        autoSwitch={autoSwitch}
        onToggleAutoSwitch={toggleAutoSwitch}
        specialty={specialty}
        onSpecialtyChange={changeSpecialty}
        onToggleSidebar={toggleSidebar}
        savingEnabled={savingEnabled}
        saveStatus={saveStatus}
      />
      <Sidebar
        open={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        conversations={savedList}
        loading={listLoading}
        activeId={conversationId}
        savingEnabled={savingEnabled}
        saveStatus={saveStatus}
        currentHasContent={exchanges.length > 0}
        showConsent={showConsent}
        onRequestSave={requestSave}
        onConfirmConsent={confirmConsent}
        onDismissConsent={dismissConsent}
        onOpenConversation={(id) => void openConversation(id)}
        onNewConversation={newConversation}
        onRename={(id, title) => void renameConversation(id, title)}
        onDelete={(id) => void deleteConversation(id)}
      />
      <main className="flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-3xl px-4 pt-6 pb-8">
          {exchanges.length === 0 ? (
            <EmptyState
              onQuickPhrase={(text, s) => {
                // The sample phrases are literal en/fr text (clinician→en, patient→fr,
                // matching EmptyState's `lang` attribute). Pin the source party lang to
                // the phrase's actual language so a user who moved it off default can't
                // submit these canned phrases under a mislabeled source language.
                const phraseLang: Lang = s === 'clinician' ? 'en' : 'fr'
                setSpeaker(s)
                setPartyLang((pl) =>
                  pl[s] === phraseLang
                    ? pl
                    : phraseLang === pl[otherOf(s)]
                      ? { ...pl, [s]: phraseLang, [otherOf(s)]: pl[s] } // avoid source==target
                      : { ...pl, [s]: phraseLang },
                )
                setDraft(text)
              }}
            />
          ) : (
            <div className="flex flex-col gap-4">
              {exchanges.map((ex) => (
                <MessageBubble
                  key={ex.id}
                  exchange={ex}
                  playing={playingId === ex.id}
                  highlight={recentlyResolved.has(ex.id)}
                  onConfirm={() => confirm(ex.id)}
                  onDiscard={() => discard(ex.id)}
                  onRetry={() => retry(ex.id)}
                  onPlayToggle={() => togglePlay(ex)}
                  onEscalate={(trigger) => void escalate(ex.id, trigger)}
                  // Only when the PATIENT was the one who heard it. A clinician-facing
                  // translation that failed verification is a read-it-again problem, not
                  // something to interrupt the consultation over.
                  onRetract={ex.speaker === 'clinician' ? () => retract(ex) : undefined}
                  // Editable except while a human translator holds it: that review is
                  // against the text they were sent, and changing it underneath them would
                  // return a correction to a sentence that no longer exists.
                  onEdit={ex.status === 'escalated' ? undefined : (text) => editExchange(ex.id, text)}
                />
              ))}
              <div ref={bottomRef} />
              {/* End-of-visit action. Lives at the foot of the conversation rather than in
                  the composer: printing take-home instructions is what you do when the
                  consult is over, and the message list already auto-scrolls here. */}
              <VisitSummaryBar
                onGenerate={() => void generateSummary()}
                clinicianTurns={summaryTurns}
                busy={summaryLoading}
                disabled={busy || summaryLoading || summarySameLang || summaryTurns < MIN_CLINICIAN_TURNS}
                hint={
                  summarySameLang
                    ? 'Choose two different languages to print a patient handout.'
                    : undefined
                }
              />
            </div>
          )}
        </div>
      </main>
      {notice && (
        <div className="pointer-events-none fixed inset-x-0 bottom-32 z-50 flex justify-center px-4">
          <button
            type="button"
            role="alert"
            onClick={() => setNotice(null)}
            className="pointer-events-auto rounded-full bg-rose-50 px-4 py-2 text-[12px] font-semibold text-rose-700 ring-1 ring-rose-200 shadow-lg dark:bg-rose-950/90 dark:text-rose-300 dark:ring-rose-500/30"
          >
            {notice}
          </button>
        </div>
      )}
      {(() => {
        const last = [...exchanges].reverse().find((e) => DELIVERED.includes(e.status))
        const replyParty: Speaker = last ? otherOf(last.speaker) : 'patient'
        return (
          <SuggestedReplies
            suggestions={busy ? [] : suggestions}
            lang={partyLang[replyParty]}
            accent={replyParty}
            onPick={pickSuggestion}
          />
        )
      })()}
      {/* Hands-free toggle, directly above the composer so the two capture modes sit
          together. `onStart` must be the click handler itself — it acquires the mic and
          unlocks audio playback, both of which need a live user gesture. */}
      <AmbientBar
        supported={ambient.supported}
        active={ambient.active}
        level={ambient.level}
        speaking={ambient.speaking}
        calibrating={ambient.calibrating}
        gated={ambient.gated}
        queueDepth={ambient.queueDepth}
        error={ambient.error}
        autoSpeak={autoSpeak}
        onToggleAutoSpeak={toggleAutoSpeak}
        speakingOut={playingId !== null || speakWaiting > 0}
        speakWaiting={speakWaiting}
        onStopSpeaking={stopSpeaking}
        onStart={() => {
          // Spend the gesture on both: Safari grants playback activation only to the element
          // touched during a real gesture, and ambient mode speaks with no gesture before it.
          unlockAudio()
          void ambient.start()
        }}
        onStop={ambient.stop}
      />
      <Composer
        speaker={speaker}
        onSpeakerChange={setSpeaker}
        clinicianLang={partyLang.clinician}
        patientLang={partyLang.patient}
        onClinicianLangChange={onClinicianLangChange}
        onPatientLangChange={onPatientLangChange}
        onSwap={onSwap}
        draft={draft}
        onDraftChange={setDraft}
        focusSignal={draftFocus}
        busy={manualBusy}
        onSend={(text, audio) => void submit(text, speaker, undefined, undefined, audio, { manual: true })}
      />
      {/* Portals itself to <body> — it must render outside #root, which the print
          stylesheet hides wholesale. Mounted only while open so focus capture/restore
          runs on open and close rather than for the lifetime of the app. */}
      {summaryOpen && (
        <VisitSummary
          summary={summary}
          loading={summaryLoading}
          error={summaryError}
          specialty={specialty}
          patientLang={partyLang.patient}
          onRetry={() => void generateSummary()}
          onCancel={cancelSummary}
          onClose={closeSummary}
        />
      )}
    </div>
  )
}
