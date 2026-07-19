import { useEffect, useMemo, useState } from 'react'
import type { Escalation } from '../lib/types'
import { langNative } from '../lib/languages'
import {
  AuthError,
  claimEscalation,
  fetchEscalations,
  subscribeEscalations,
  type TranslatorProfile,
} from './api'
import { fmtAge, PairLabel, ScorePill, toMs, TriggerBadges } from './ui'

interface Props {
  token: string
  translator: TranslatorProfile
  onClaim: (escalation: Escalation) => void
  onAuthExpired: () => void
}

function snippet(text: string, max = 140): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}

export default function Queue({ token, translator, onClaim, onAuthExpired }: Props) {
  const [escalations, setEscalations] = useState<Map<number, Escalation>>(new Map())
  const [loadError, setLoadError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [claiming, setClaiming] = useState<number | null>(null)
  const [now, setNow] = useState(() => Date.now())

  // Initial load + live SSE updates: upsert on created/claimed/released,
  // drop on resolved (or a status the queue no longer shows).
  useEffect(() => {
    let alive = true
    const load = () =>
      fetchEscalations()
        .then((list) => {
          if (!alive) return
          setEscalations(new Map(list.map((e) => [e.id, e])))
          setLoadError(null)
        })
        .catch((err) => {
          if (alive) setLoadError(err instanceof Error ? err.message : 'Could not load the queue.')
        })
    load()
    const unsubscribe = subscribeEscalations((type, esc) => {
      if (!alive) return
      setEscalations((prev) => {
        const next = new Map(prev)
        if (type === 'escalation_resolved' || esc.status === 'resolved' || esc.status === 'cancelled') next.delete(esc.id)
        else next.set(esc.id, esc)
        return next
      })
    })
    return () => {
      alive = false
      unsubscribe()
    }
  }, [])

  // Age labels tick every 15s.
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 15_000)
    return () => clearInterval(t)
  }, [])

  // Transient notice (409 races etc.).
  useEffect(() => {
    if (!notice) return
    const t = setTimeout(() => setNotice(null), 4000)
    return () => clearTimeout(t)
  }, [notice])

  // A translator with "en-fr" handles both en→fr and fr→en escalations.
  const pairs = useMemo(() => new Set(translator.languagePairs), [translator.languagePairs])
  const rows = useMemo(
    () =>
      [...escalations.values()]
        .filter((e) => e.status === 'open' || e.status === 'claimed')
        .filter((e) => pairs.has(`${e.sourceLang}-${e.targetLang}`) || pairs.has(`${e.targetLang}-${e.sourceLang}`))
        .sort((a, b) => toMs(a.createdAt) - toMs(b.createdAt)),
    [escalations, pairs],
  )

  const handleClaim = async (esc: Escalation) => {
    if (claiming) return
    setClaiming(esc.id)
    try {
      const result = await claimEscalation(token, esc.id)
      if (result.ok) {
        onClaim(result.escalation ?? { ...esc, status: 'claimed', claimedBy: translator.id })
      } else if (result.status === 409) {
        setNotice('Another translator claimed that one first.')
        // The claimed event also arrives via SSE; refresh keeps the row honest either way.
        fetchEscalations()
          .then((list) => setEscalations(new Map(list.map((e) => [e.id, e]))))
          .catch(() => {})
      } else if (result.status === 404) {
        setNotice('That escalation is gone — removing it from the queue.')
        setEscalations((prev) => {
          const next = new Map(prev)
          next.delete(esc.id)
          return next
        })
      } else {
        setNotice(result.message)
      }
    } catch (err) {
      if (err instanceof AuthError) onAuthExpired()
      else setNotice(err instanceof Error ? err.message : 'Claim failed.')
    } finally {
      setClaiming(null)
    }
  }

  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-6">
      <div className="mb-4 flex items-baseline gap-2">
        <h1 className="font-brand text-[20px] font-semibold tracking-tight text-ink">Escalation queue</h1>
        <span className="text-[12px] text-slate-500 dark:text-slate-400">
          {rows.length === 0 ? 'nothing waiting' : `${rows.length} waiting · oldest first`}
        </span>
      </div>

      {notice && (
        <div role="status" className="msg-enter mb-3 rounded-xl bg-amber-50 px-3 py-2 text-[12px] font-medium text-amber-700 ring-1 ring-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:ring-amber-500/30">
          {notice}
        </div>
      )}
      {loadError && (
        <div role="alert" className="mb-3 rounded-xl bg-rose-50 px-3 py-2 text-[12px] text-rose-700 ring-1 ring-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:ring-rose-500/30">
          {loadError}
        </div>
      )}

      {rows.length === 0 && !loadError && (
        <div className="rounded-2xl bg-white/60 px-6 py-10 text-center ring-1 ring-slate-900/5 dark:bg-slate-800/60 dark:ring-white/10">
          <p className="text-[14px] font-semibold text-ink">Queue is clear</p>
          <p className="mt-1 text-[12.5px] text-slate-500 dark:text-slate-400">
            New escalations for {translator.languagePairs.join(', ').toUpperCase()} appear here live.
          </p>
        </div>
      )}

      <ul className="space-y-3">
        {rows.map((esc) => {
          const claimedByOther = esc.status === 'claimed'
          return (
            <li
              key={esc.id}
              className="msg-enter rounded-2xl bg-white px-4 py-3.5 ring-1 ring-slate-900/5 shadow-[0_1px_2px_rgba(2,32,41,0.05),0_10px_28px_-14px_rgba(2,32,41,0.18)] dark:bg-slate-800 dark:ring-white/10 dark:shadow-[0_1px_2px_rgba(0,0,0,0.25),0_10px_28px_-14px_rgba(0,0,0,0.5)]"
            >
              <div className="flex flex-wrap items-center gap-2">
                <PairLabel sourceLang={esc.sourceLang} targetLang={esc.targetLang} />
                <TriggerBadges trigger={esc.trigger} />
                <ScorePill score={esc.exchange.score} />
                <span className="ml-auto text-[10.5px] font-medium text-slate-500 dark:text-slate-400" title="Time in queue">
                  {fmtAge(esc.createdAt, now)} in queue
                </span>
              </div>

              <div className="mt-2.5 space-y-1.5">
                <p className="text-[13px] leading-relaxed text-slate-500 dark:text-slate-400" lang={esc.sourceLang} dir="auto">
                  <span className="mr-1.5 text-[9.5px] font-bold tracking-widest text-slate-400 uppercase dark:text-slate-500">
                    {langNative(esc.sourceLang)}
                  </span>
                  {snippet(esc.exchange.original)}
                </p>
                <p className="text-[13.5px] leading-relaxed font-[450] text-ink" lang={esc.targetLang} dir="auto">
                  <span className="mr-1.5 text-[9.5px] font-bold tracking-widest text-slate-400 uppercase dark:text-slate-500">
                    AI draft
                  </span>
                  {snippet(esc.exchange.translation)}
                </p>
              </div>

              <div className="mt-3 flex items-center justify-between gap-2">
                {claimedByOther ? (
                  <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[10.5px] font-semibold text-slate-500 ring-1 ring-slate-200 dark:bg-slate-700/60 dark:text-slate-300 dark:ring-slate-600">
                    Claimed by another translator
                  </span>
                ) : (
                  <span />
                )}
                {!claimedByOther && (
                  <button
                    type="button"
                    onClick={() => handleClaim(esc)}
                    disabled={claiming !== null}
                    className="rounded-full bg-teal-700 px-4 py-1.5 text-[12px] font-semibold text-white shadow-md shadow-teal-700/25 transition hover:bg-teal-800 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {claiming === esc.id ? 'Claiming…' : 'Claim'}
                  </button>
                )}
              </div>
            </li>
          )
        })}
      </ul>
    </main>
  )
}
