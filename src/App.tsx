import { useEffect, useRef, useState } from 'react'
import type { Exchange, HistoryEntry, Lang, Mode, Speaker } from './lib/types'
import { CONFIDENCE_THRESHOLD } from './lib/types'
import { createEscalation, fetchHealth, openEscalationStream, streamTranslate } from './lib/api'
import type { EscalationTrigger } from './lib/api'
import { speak } from './lib/speech'
import type { TranscriptAudio } from './lib/speech'
import { DEFAULT_SPECIALTY } from './lib/specialties'
import Header from './components/Header'
import Onboarding from './components/Onboarding'
import EmptyState from './components/EmptyState'
import MessageBubble from './components/MessageBubble'
import SuggestedReplies from './components/SuggestedReplies'
import Composer from './components/Composer'

export default function App() {
  const [exchanges, setExchanges] = useState<Exchange[]>([])
  const [speaker, setSpeaker] = useState<Speaker>('clinician')
  const [partyLang, setPartyLang] = useState<Record<Speaker, Lang>>({ clinician: 'en', patient: 'fr' })
  const [mode, setMode] = useState<Mode>('refined')
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [healthOk, setHealthOk] = useState<boolean | null>(null)
  const [playingId, setPlayingId] = useState<string | null>(null)
  const [suggestions, setSuggestions] = useState<string[]>([])
  // Transient, non-blocking notice (e.g. a failed escalation request).
  const [notice, setNotice] = useState<string | null>(null)
  // The pre-paint script in index.html already resolved stored/system theme.
  const [dark, setDark] = useState(() => document.documentElement.classList.contains('dark'))
  const [specialty, setSpecialty] = useState(() => localStorage.getItem('contexta-specialty') ?? DEFAULT_SPECIALTY)
  const [onboarded, setOnboarded] = useState(() => localStorage.getItem('contexta-onboarding-complete') === 'true')

  const exchangesRef = useRef(exchanges)
  exchangesRef.current = exchanges
  const stopSpeechRef = useRef<() => void>(() => {})
  const abortRef = useRef<AbortController | null>(null)
  const bottomRef = useRef<HTMLDivElement>(null)
  const prevCountRef = useRef(0)
  const suggestSeqRef = useRef(0) // increments per fetch AND per new exchange, for stale-drop
  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    fetchHealth().then((h) => setHealthOk(h?.ok ?? null))
  }, [])

  // Scroll only when a message is added — not on every streamed token, so the
  // clinician can scroll back through history while a translation is in flight.
  useEffect(() => {
    if (exchanges.length > prevCountRef.current) {
      bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
    }
    prevCountRef.current = exchanges.length
  }, [exchanges.length])

  const otherOf = (s: Speaker): Speaker => (s === 'clinician' ? 'patient' : 'clinician')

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
          onVerdict: (v) => {
            const delivered = v.score !== null && v.score >= CONFIDENCE_THRESHOLD
            patch(id, {
              score: v.score,
              issues: v.issues,
              summary: v.summary,
              status: delivered ? 'auto' : 'needs_confirmation',
            })
            if (delivered) void fetchSuggestions(otherOf(asSpeaker))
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

  const escalate = async (id: string, trigger: EscalationTrigger[]) => {
    const ex = exchangesRef.current.find((e) => e.id === id)
    if (!ex || ex.status === 'escalated' || ex.status === 'human_verified') return
    try {
      await createEscalation(ex, trigger)
      patch(id, { status: 'escalated' })
    } catch (err) {
      // Non-blocking: the exchange keeps its previous state and the chat stays usable.
      showNotice(err instanceof Error ? err.message : 'Could not request a human translator.')
    }
  }

  // Listen for human-translator resolutions while any exchange is out for review.
  const hasEscalated = exchanges.some((e) => e.status === 'escalated')
  useEffect(() => {
    if (!hasEscalated) return
    return openEscalationStream({
      onResolved: (esc) => {
        const exchangeId = esc.exchange?.id
        if (!exchangeId) return
        setExchanges((prev) =>
          prev.map((e) =>
            e.id === exchangeId && e.status === 'escalated'
              ? {
                  ...e,
                  humanCorrection: esc.correctedTranslation ?? e.translation,
                  translation: esc.correctedTranslation ?? e.translation,
                  status: 'human_verified',
                }
              : e,
          ),
        )
      },
    })
  }, [hasEscalated])

  const confirm = (id: string) => {
    patch(id, { status: 'confirmed' })
    const ex = exchangesRef.current.find((e) => e.id === id)
    if (ex) void fetchSuggestions(otherOf(ex.speaker))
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

  const onSourceLangChange = (l: Lang) =>
    setPartyLang((pl) =>
      l === pl[otherOf(speaker)] ? { ...pl, [speaker]: l, [otherOf(speaker)]: pl[speaker] } : { ...pl, [speaker]: l },
    )
  const onTargetLangChange = (l: Lang) =>
    setPartyLang((pl) =>
      l === pl[speaker] ? { ...pl, [otherOf(speaker)]: l, [speaker]: pl[otherOf(speaker)] } : { ...pl, [otherOf(speaker)]: l },
    )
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

  const changeSpecialty = (value: string) => {
    setSpecialty(value)
    localStorage.setItem('contexta-specialty', value)
  }

  const completeOnboarding = (value: string) => {
    changeSpecialty(value)
    localStorage.setItem('contexta-onboarding-complete', 'true')
    setOnboarded(true)
  }

  const reset = () => {
    if (exchanges.length && !window.confirm('End this session and clear the conversation?')) return
    abortRef.current?.abort()
    stopSpeechRef.current()
    setPlayingId(null)
    // Release any in-memory audio clips attached to recorded exchanges.
    exchangesRef.current.forEach((e) => e.audioUrl && URL.revokeObjectURL(e.audioUrl))
    setExchanges([])
    setDraft('')
    setSuggestions([])
    suggestSeqRef.current++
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
        sourceLang={partyLang[speaker]}
        targetLang={partyLang[otherOf(speaker)]}
        specialty={specialty}
        onSpecialtyChange={changeSpecialty}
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
        sourceLang={partyLang[speaker]}
        targetLang={partyLang[otherOf(speaker)]}
        onSourceLangChange={onSourceLangChange}
        onTargetLangChange={onTargetLangChange}
        onSwap={onSwap}
        draft={draft}
        onDraftChange={setDraft}
        busy={busy}
        onSend={(text, audio) => void submit(text, speaker, undefined, undefined, audio)}
      />
    </div>
  )
}
