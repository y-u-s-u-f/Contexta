import { useEffect, useRef, useState } from 'react'
import type { Exchange, Mode, Speaker } from './lib/types'
import { CONFIDENCE_THRESHOLD, SPEAKER_META } from './lib/types'
import { fetchHealth, streamTranslate } from './lib/api'
import { speak } from './lib/speech'
import Header from './components/Header'
import EmptyState from './components/EmptyState'
import MessageBubble from './components/MessageBubble'
import Composer from './components/Composer'

export default function App() {
  const [exchanges, setExchanges] = useState<Exchange[]>([])
  const [speaker, setSpeaker] = useState<Speaker>('clinician')
  const [mode, setMode] = useState<Mode>('refined')
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [healthOk, setHealthOk] = useState<boolean | null>(null)
  const [playingId, setPlayingId] = useState<string | null>(null)

  const exchangesRef = useRef(exchanges)
  exchangesRef.current = exchanges
  const stopSpeechRef = useRef<() => void>(() => {})
  const abortRef = useRef<AbortController | null>(null)
  const bottomRef = useRef<HTMLDivElement>(null)
  const prevCountRef = useRef(0)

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

  const patch = (id: string, updates: Partial<Exchange>) =>
    setExchanges((prev) => prev.map((e) => (e.id === id ? { ...e, ...updates } : e)))

  // Never let an error downgrade a settled or gated exchange: a low-scoring
  // translation must stay blurred behind its confirmation card even if the
  // connection drops afterwards.
  const SETTLED: Exchange['status'][] = ['auto', 'confirmed', 'needs_confirmation', 'rejected']
  const patchError = (id: string, message: string) =>
    setExchanges((prev) =>
      prev.map((e) => (e.id === id && !SETTLED.includes(e.status) ? { ...e, status: 'error', error: message } : e)),
    )

  async function submit(text: string, asSpeaker: Speaker) {
    const trimmed = text.trim()
    if (!trimmed || busy) return
    const meta = SPEAKER_META[asSpeaker]
    const id = crypto.randomUUID()
    // Context = the exchanges that actually reached the other person
    const context = exchangesRef.current
      .filter((e) => e.status === 'auto' || e.status === 'confirmed')
      .slice(-6)
      .map((e) => ({ speaker: e.speaker, sourceLang: e.sourceLang, original: e.original }))

    setExchanges((prev) => [
      ...prev,
      {
        id,
        speaker: asSpeaker,
        sourceLang: meta.lang,
        targetLang: meta.target,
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
      },
    ])
    setDraft('')
    setBusy(true)
    const ctrl = new AbortController()
    abortRef.current = ctrl
    try {
      await streamTranslate(
        { text: trimmed, sourceLang: meta.lang, targetLang: meta.target, mode, context },
        {
          onAnchors: (anchors) => patch(id, { anchors }),
          onDelta: (t) =>
            setExchanges((prev) => prev.map((e) => (e.id === id ? { ...e, translation: e.translation + t } : e))),
          onTranslation: (t) => patch(id, { translation: t, status: 'backtranslating' }),
          onStage: (stage) => patch(id, { status: stage }),
          onBackTranslation: (t) => patch(id, { backTranslation: t }),
          onVerdict: (v) =>
            patch(id, {
              score: v.score,
              issues: v.issues,
              summary: v.summary,
              status: v.score !== null && v.score >= CONFIDENCE_THRESHOLD ? 'auto' : 'needs_confirmation',
            }),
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

  const confirm = (id: string) => patch(id, { status: 'confirmed' })

  const discard = (id: string) => {
    const ex = exchangesRef.current.find((e) => e.id === id)
    if (!ex) return
    patch(id, { status: 'rejected' })
    setSpeaker(ex.speaker)
    setDraft(ex.original)
  }

  const retry = (id: string) => {
    const ex = exchangesRef.current.find((e) => e.id === id)
    if (!ex || busy) return
    setExchanges((prev) => prev.filter((e) => e.id !== id))
    void submit(ex.original, ex.speaker)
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

  const reset = () => {
    if (exchanges.length && !window.confirm('End this session and clear the conversation?')) return
    abortRef.current?.abort()
    stopSpeechRef.current()
    setPlayingId(null)
    setExchanges([])
    setDraft('')
  }

  return (
    <div className="flex h-full flex-col">
      <Header mode={mode} onModeChange={setMode} onReset={reset} healthOk={healthOk} />
      <main className="flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-3xl px-4 pt-6 pb-8">
          {exchanges.length === 0 ? (
            <EmptyState
              onQuickPhrase={(text, s) => {
                setSpeaker(s)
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
                />
              ))}
              <div ref={bottomRef} />
            </div>
          )}
        </div>
      </main>
      <Composer
        speaker={speaker}
        onSpeakerChange={setSpeaker}
        draft={draft}
        onDraftChange={setDraft}
        busy={busy}
        onSend={(text) => void submit(text, speaker)}
      />
    </div>
  )
}
