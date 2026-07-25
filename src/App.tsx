import { useEffect, useRef, useState } from 'react'
import type { ConversationListItem, Exchange, HistoryEntry, Lang, Mode, SaveStatus, Speaker } from './lib/types'
import { CONFIDENCE_THRESHOLD } from './lib/types'
import {
  createConversation,
  createEscalation,
  deleteConversation as apiDeleteConversation,
  fetchHealth,
  getConversation,
  listConversations,
  openEscalationStream,
  patchConversation,
  putConversationExchanges,
  streamTranslate,
} from './lib/api'
import type { Escalation } from './lib/types'
import type { ApiError, EscalationTrigger } from './lib/api'
import { speak, prefetchSpeech } from './lib/speech'
import type { TranscriptAudio } from './lib/speech'
import { DEFAULT_SPECIALTY } from './lib/specialties'
import Header from './components/Header'
import Sidebar from './components/Sidebar'
import Onboarding from './components/Onboarding'
import EmptyState from './components/EmptyState'
import MessageBubble from './components/MessageBubble'
import SuggestedReplies from './components/SuggestedReplies'
import Composer from './components/Composer'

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
  const [busy, setBusy] = useState(false)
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
  const stopSpeechRef = useRef<() => void>(() => {})
  const abortRef = useRef<AbortController | null>(null)
  const bottomRef = useRef<HTMLDivElement>(null)
  const prevCountRef = useRef(0)
  const suggestSeqRef = useRef(0) // increments per fetch AND per new exchange, for stale-drop
  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const titleFlashRef = useRef<ReturnType<typeof setInterval> | null>(null)
  // Increments per server autosave so a slow in-flight PUT can't clobber a newer one's status.
  const saveSeqRef = useRef(0)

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

  const patch = (id: string, updates: Partial<Exchange>) =>
    setExchanges((prev) => prev.map((e) => (e.id === id ? { ...e, ...updates } : e)))

  // Never let an error downgrade a settled or gated exchange: a low-scoring
  // translation must stay blurred behind its confirmation card even if the
  // connection drops afterwards.
  const SETTLED: Exchange['status'][] = ['auto', 'confirmed', 'needs_confirmation', 'rejected', 'escalated', 'human_verified']

  // Exchanges whose translation actually reached the other person (context, suggestions).
  const DELIVERED: Exchange['status'][] = ['auto', 'confirmed', 'human_verified']
  const patchError = (id: string, message: string) =>
    setExchanges((prev) =>
      prev.map((e) => (e.id === id && !SETTLED.includes(e.status) ? { ...e, status: 'error', error: message } : e)),
    )

  async function submit(text: string, asSpeaker: Speaker, srcOverride?: Lang, tgtOverride?: Lang, audio?: TranscriptAudio) {
    const trimmed = text.trim()
    if (!trimmed || busy) return
    const srcLang = srcOverride ?? partyLang[asSpeaker]
    const tgtLang = tgtOverride ?? partyLang[otherOf(asSpeaker)]
    const id = crypto.randomUUID()
    // Context = the exchanges that actually reached the other person
    const context = exchangesRef.current
      .filter((e) => DELIVERED.includes(e.status))
      .slice(-6)
      .map((e) => ({ speaker: e.speaker, sourceLang: e.sourceLang, original: e.original }))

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
    setBusy(true)
    setSuggestions([])
    suggestSeqRef.current++
    const ctrl = new AbortController()
    abortRef.current = ctrl
    try {
      await streamTranslate(
        { id, text: trimmed, sourceLang: srcLang, targetLang: tgtLang, mode, context, specialty },
        {
          onAnchors: (anchors) => patch(id, { anchors }),
          onEnrichment: (enrichment) => patch(id, { enrichment }),
          onDelta: (t) =>
            setExchanges((prev) => prev.map((e) => (e.id === id ? { ...e, translation: e.translation + t } : e))),
          onTranslation: (t) => patch(id, { translation: t, status: 'backtranslating' }),
          onStage: (stage) => patch(id, { status: stage }),
          onBackTranslation: (t) => patch(id, { backTranslation: t }),
          onRouting: (routing) => patch(id, { routing }),
          onMedications: (medications) => patch(id, { medications }),
          onVerdict: (v) => {
            const delivered = v.score !== null && v.score >= CONFIDENCE_THRESHOLD
            patch(id, {
              score: v.score,
              issues: v.issues,
              summary: v.summary,
              status: delivered ? 'auto' : 'needs_confirmation',
            })
            if (delivered) {
              void fetchSuggestions(otherOf(asSpeaker))
              maybeAutoSwitch(asSpeaker)
            }
          },
          onError: (message) => patchError(id, message),
        },
        ctrl.signal,
      )
    } catch (err) {
      if (!ctrl.signal.aborted) {
        patchError(id, err instanceof Error ? err.message : 'Translation failed.')
      }
    } finally {
      setBusy(false)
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
    setSuggestions([])
    suggestSeqRef.current++
    fetch('/api/exchange-action', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, action: 'rejected' }),
    }).catch((err) => console.warn('[audit]', err))
  }

  const retry = (id: string) => {
    const ex = exchangesRef.current.find((e) => e.id === id)
    if (!ex || busy) return
    if (ex.audioUrl) URL.revokeObjectURL(ex.audioUrl)
    setExchanges((prev) => prev.filter((e) => e.id !== id))
    setSuggestions([])
    suggestSeqRef.current++
    void submit(ex.original, ex.speaker, ex.sourceLang, ex.targetLang)
  }

  const togglePlay = (ex: Exchange) => {
    if (playingId === ex.id) {
      stopSpeechRef.current()
      setPlayingId(null)
      return
    }
    stopSpeechRef.current()
    setPlayingId(ex.id)
    stopSpeechRef.current = speak(ex.translation, ex.targetLang, () =>
      setPlayingId((cur) => (cur === ex.id ? null : cur)),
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

  // Default title from the first non-empty original text, else a timestamp.
  const defaultTitle = (): string => {
    const first = exchangesRef.current.find((e) => e.original?.trim())
    return first ? first.original.trim().slice(0, 60) : new Date().toLocaleString()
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
      })
      setConversationId(conv.id)
      setSavingEnabled(true)
      setSaveStatus('saved')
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
      abortRef.current?.abort()
      stopSpeechRef.current()
      setPlayingId(null)
      exchangesRef.current.forEach((e) => e.audioUrl && URL.revokeObjectURL(e.audioUrl))
      setExchanges(conv.exchanges)
      setPartyLang({ clinician: conv.clinicianLang, patient: conv.patientLang })
      if (conv.specialty) changeSpecialty(conv.specialty)
      if (conv.mode) setMode(conv.mode)
      setConversationId(conv.id)
      setSavingEnabled(true)
      setSaveStatus('saved')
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
      await patchConversation(id, { title })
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
    abortRef.current?.abort()
    stopSpeechRef.current()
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
                />
              ))}
              <div ref={bottomRef} />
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
        busy={busy}
        onSend={(text, audio) => void submit(text, speaker, undefined, undefined, audio)}
      />
    </div>
  )
}
