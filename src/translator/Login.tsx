import { useState } from 'react'
import { login, type Session } from './api'

// Seeded demo translators (PIN 1234) — quick-pick chips that prefill the name.
const QUICK_PICKS = [
  { name: 'Marie Tremblay', pairs: 'EN ⇄ FR' },
  { name: 'Omar Haddad', pairs: 'EN ⇄ AR' },
  { name: 'Priya Sharma', pairs: 'EN ⇄ HI · UR · FR' },
]

interface Props {
  onLogin: (session: Session) => void
}

export default function Login({ onLogin }: Props) {
  const [name, setName] = useState('')
  const [pin, setPin] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!name.trim() || !pin.trim() || busy) return
    setBusy(true)
    setError(null)
    try {
      onLogin(await login(name.trim(), pin.trim()))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed.')
      setBusy(false)
    }
  }

  return (
    <main className="flex min-h-[70vh] items-center justify-center px-4">
      <div className="w-full max-w-md rounded-2xl bg-white px-6 py-7 ring-1 ring-slate-900/5 shadow-[0_1px_2px_rgba(2,32,41,0.05),0_10px_28px_-14px_rgba(2,32,41,0.18)] dark:bg-slate-800 dark:ring-white/10 dark:shadow-[0_1px_2px_rgba(0,0,0,0.25),0_10px_28px_-14px_rgba(0,0,0,0.5)]">
        <h1 className="font-brand text-[22px] font-semibold tracking-tight text-ink">Translator sign-in</h1>
        <p className="mt-1 text-[12.5px] text-slate-500 dark:text-slate-400">
          Review escalated translations for your language pairs.
        </p>

        <div className="mt-4 flex flex-wrap gap-1.5" role="group" aria-label="Demo translators">
          {QUICK_PICKS.map((p) => (
            <button
              key={p.name}
              type="button"
              onClick={() => setName(p.name)}
              aria-pressed={name === p.name}
              className={`rounded-full px-3 py-1.5 text-xs font-semibold ring-1 transition ${
                name === p.name
                  ? 'bg-teal-700 text-white ring-teal-700'
                  : 'bg-white text-slate-600 ring-slate-900/10 hover:text-slate-800 dark:bg-slate-800 dark:text-slate-300 dark:ring-white/10 dark:hover:text-slate-100'
              }`}
              title={p.pairs}
            >
              {p.name}
            </button>
          ))}
        </div>

        <form onSubmit={submit} className="mt-4 space-y-3">
          <label className="block">
            <span className="text-[10.5px] font-bold tracking-wider text-slate-500 uppercase dark:text-slate-400">Name</span>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoComplete="username"
              placeholder="e.g. Marie Tremblay"
              className="mt-1 w-full rounded-xl bg-slate-50 px-3 py-2 text-[13.5px] text-ink ring-1 ring-slate-900/10 outline-none placeholder:text-slate-400 focus:ring-2 focus:ring-teal-600/50 dark:bg-slate-900/60 dark:ring-white/10"
            />
          </label>
          <label className="block">
            <span className="text-[10.5px] font-bold tracking-wider text-slate-500 uppercase dark:text-slate-400">PIN</span>
            <input
              type="password"
              value={pin}
              onChange={(e) => setPin(e.target.value)}
              autoComplete="current-password"
              inputMode="numeric"
              placeholder="••••"
              className="mt-1 w-full rounded-xl bg-slate-50 px-3 py-2 text-[13.5px] text-ink ring-1 ring-slate-900/10 outline-none placeholder:text-slate-400 focus:ring-2 focus:ring-teal-600/50 dark:bg-slate-900/60 dark:ring-white/10"
            />
          </label>

          {error && (
            <p role="alert" className="rounded-xl bg-rose-50 px-3 py-2 text-[12px] text-rose-700 ring-1 ring-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:ring-rose-500/30">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={!name.trim() || !pin.trim() || busy}
            className="w-full rounded-xl bg-teal-700 px-4 py-2.5 text-[13.5px] font-semibold text-white shadow-md shadow-teal-700/25 transition hover:bg-teal-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy ? 'Signing in…' : 'Sign in'}
          </button>
        </form>
      </div>
    </main>
  )
}
