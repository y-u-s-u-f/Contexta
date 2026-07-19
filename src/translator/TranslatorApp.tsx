import { useState } from 'react'
import type { Escalation } from '../lib/types'
import { loadSession, saveSession, type Session } from './api'
import Login from './Login'
import Queue from './Queue'
import Review from './Review'
import './translator.css'

// Human-translator dashboard: Login → Queue → Review, plain state, no router.
export default function TranslatorApp() {
  const [session, setSession] = useState<Session | null>(() => loadSession())
  const [active, setActive] = useState<Escalation | null>(null) // escalation claimed by me, under review

  const signIn = (s: Session) => {
    saveSession(s)
    setSession(s)
  }

  const signOut = () => {
    saveSession(null)
    setSession(null)
    setActive(null)
  }

  if (!session) return <Login onLogin={signIn} />

  const { token, translator } = session

  return (
    <div className="flex min-h-full flex-col">
      <header className="sticky top-0 z-20 border-b border-slate-900/5 bg-white/70 backdrop-blur-xl dark:border-white/10 dark:bg-slate-900/70">
        <div className="mx-auto flex w-full max-w-3xl items-center gap-3 px-4 py-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-teal-700 shadow-md shadow-teal-700/25">
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="white" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M3 12h4l2-5 3.5 10 2-5H21" />
            </svg>
          </div>
          <div className="mr-auto flex items-baseline gap-1.5">
            <span className="font-brand text-[21px] font-semibold tracking-tight text-ink">Contexta</span>
            <span className="hidden text-[10px] font-bold tracking-[0.22em] text-teal-700 sm:inline dark:text-teal-400">
              TRANSLATOR
            </span>
          </div>

          <div className="min-w-0 text-right leading-tight">
            <p className="truncate text-[12.5px] font-semibold text-ink">{translator.name}</p>
            <p className="text-[10.5px] font-medium tracking-wide text-slate-500 uppercase dark:text-slate-400">
              {translator.languagePairs.map((p) => p.replace('-', ' ⇄ ')).join(' · ')}
            </p>
          </div>
          <button
            type="button"
            onClick={signOut}
            title="Sign out"
            aria-label="Sign out"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-slate-400 transition hover:bg-slate-900/5 hover:text-slate-600 dark:hover:bg-white/10 dark:hover:text-slate-300"
          >
            <svg viewBox="0 0 24 24" className="h-4.5 w-4.5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9" />
            </svg>
          </button>
        </div>
      </header>

      {active ? (
        <Review
          key={active.id}
          escalation={active}
          token={token}
          onDone={() => setActive(null)}
          onAuthExpired={signOut}
        />
      ) : (
        <Queue token={token} translator={translator} onClaim={setActive} onAuthExpired={signOut} />
      )}
    </div>
  )
}
