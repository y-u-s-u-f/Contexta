import type { Mode, Lang } from '../lib/types'
import { langName } from '../lib/languages'

interface Props {
  mode: Mode
  onModeChange: (mode: Mode) => void
  onReset: () => void
  healthOk: boolean | null
  sourceLang: Lang
  targetLang: Lang
}

export default function Header({ mode, onModeChange, onReset, healthOk, sourceLang, targetLang }: Props) {
  return (
    <header className="sticky top-0 z-20 border-b border-slate-900/5 bg-white/70 backdrop-blur-xl">
      <div className="mx-auto flex w-full max-w-3xl items-center gap-3 px-4 py-3">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-teal-700 shadow-md shadow-teal-700/25">
          <svg
            viewBox="0 0 24 24"
            className="h-5 w-5"
            fill="none"
            stroke="white"
            strokeWidth={2.2}
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden
          >
            <path d="M3 12h4l2-5 3.5 10 2-5H21" />
          </svg>
        </div>
        <div className="mr-auto flex items-baseline gap-1.5">
          <span className="font-brand text-[21px] font-semibold tracking-tight text-ink">Contexta</span>
          <span className="hidden text-[10px] font-bold tracking-[0.22em] text-teal-700 sm:inline">HEALTH</span>
        </div>

        <span
          className="hidden items-center gap-1 rounded-full bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-600 ring-1 ring-slate-900/10 sm:flex"
          title={`${langName(sourceLang)} ⇄ ${langName(targetLang)} medical interpreting`}
        >
          {sourceLang.toUpperCase()} <span className="text-teal-700">⇄</span> {targetLang.toUpperCase()}
        </span>

        <div className="flex rounded-full bg-slate-900/5 p-0.5" role="group" aria-label="Translation mode">
          {(
            [
              { value: 'refined', label: 'Refined', title: 'Natural, well-formed phrasing (recommended)' },
              { value: 'direct', label: 'Direct', title: 'Literal, word-for-word phrasing' },
            ] as const
          ).map((m) => (
            <button
              key={m.value}
              type="button"
              title={m.title}
              aria-pressed={mode === m.value}
              onClick={() => onModeChange(m.value)}
              className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
                mode === m.value ? 'bg-white text-ink shadow-sm' : 'text-slate-500 hover:text-slate-700'
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={onReset}
          title="New session"
          aria-label="New session"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-slate-400 transition hover:bg-slate-900/5 hover:text-slate-600"
        >
          <svg viewBox="0 0 24 24" className="h-4.5 w-4.5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M3 12a9 9 0 1 1 2.64 6.36M3 12V7m0 5h5" />
          </svg>
        </button>
      </div>

      {healthOk === false && (
        <div className="border-t border-rose-200 bg-rose-50 px-4 py-2 text-center text-xs font-medium text-rose-700">
          OPENROUTER_API_KEY is missing — add it to <code className="font-mono">.env</code> and restart the server.
        </div>
      )}
    </header>
  )
}
