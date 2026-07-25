import type { Mode, Lang, SaveStatus } from '../lib/types'
import { langName } from '../lib/languages'
import { SPECIALTIES, labelForSpecialty } from '../lib/specialties'

interface Props {
  mode: Mode
  onModeChange: (mode: Mode) => void
  onReset: () => void
  dark: boolean
  onToggleTheme: () => void
  healthOk: boolean | null
  // Role-anchored, matching the composer selectors: clinician language then patient language.
  clinicianLang: Lang
  patientLang: Lang
  autoSwitch: boolean
  onToggleAutoSwitch: () => void
  specialty: string
  onSpecialtyChange: (specialty: string) => void
  // Saved-conversations sidebar + opt-in autosave status.
  onToggleSidebar: () => void
  savingEnabled: boolean
  saveStatus: SaveStatus
}

export default function Header({ mode, onModeChange, onReset, dark, onToggleTheme, healthOk, clinicianLang, patientLang, autoSwitch, onToggleAutoSwitch, specialty, onSpecialtyChange, onToggleSidebar, savingEnabled, saveStatus }: Props) {
  return (
    <header className="sticky top-0 z-20 border-b border-slate-900/5 bg-white/70 backdrop-blur-xl dark:border-white/10 dark:bg-slate-900/70">
      <div className="mx-auto flex w-full max-w-3xl items-center gap-3 px-4 py-3">
        <button
          type="button"
          onClick={onToggleSidebar}
          title="Saved conversations"
          aria-label="Open saved conversations"
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-slate-500 transition hover:bg-slate-900/5 hover:text-slate-700 dark:text-slate-400 dark:hover:bg-white/10 dark:hover:text-slate-200"
        >
          <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M3 6h18M3 12h18M3 18h18" />
          </svg>
        </button>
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
          <span className="hidden text-[10px] font-bold tracking-[0.22em] text-teal-700 sm:inline dark:text-teal-400">HEALTH</span>
        </div>

        <span
          className="hidden items-center gap-1 rounded-full bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-600 ring-1 ring-slate-900/10 sm:flex dark:bg-slate-800 dark:text-slate-300 dark:ring-white/10"
          title={`${langName(clinicianLang)} (clinician) ⇄ ${langName(patientLang)} (patient) medical interpreting`}
        >
          {clinicianLang.toUpperCase()} <span className="text-teal-700 dark:text-teal-400">⇄</span> {patientLang.toUpperCase()}
        </span>

        {savingEnabled && (
          <button
            type="button"
            onClick={onToggleSidebar}
            title="Saving is on — open saved conversations"
            aria-label={saveStatus === 'saving' ? 'Saving' : saveStatus === 'error' ? 'Save failed' : 'Saved'}
            className={`hidden shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold ring-1 transition sm:flex ${
              saveStatus === 'error'
                ? 'bg-rose-50 text-rose-700 ring-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:ring-rose-500/30'
                : 'bg-teal-50 text-teal-700 ring-teal-600/20 dark:bg-teal-500/10 dark:text-teal-300 dark:ring-teal-400/25'
            }`}
          >
            <span className="relative flex h-1.5 w-1.5">
              {saveStatus === 'saving' && (
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-teal-500/60" />
              )}
              <span className={`relative inline-flex h-1.5 w-1.5 rounded-full ${saveStatus === 'error' ? 'bg-rose-500' : 'bg-teal-500'}`} />
            </span>
            {saveStatus === 'saving' ? 'Saving…' : saveStatus === 'error' ? 'Save failed' : 'Saved'}
          </button>
        )}

        <label
          className="relative flex items-center gap-1 rounded-full bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-600 ring-1 ring-slate-900/10 transition hover:ring-slate-900/20 dark:bg-slate-800 dark:text-slate-300 dark:ring-white/10 dark:hover:ring-white/20"
          title="Change clinical specialty"
        >
          <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 text-teal-700 dark:text-teal-400" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M8 2v4m8-4v4M4 8h16v11a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2Z" />
            <path d="M9 14h6m-3-3v6" />
          </svg>
          <span className="max-w-[9rem] truncate">{labelForSpecialty(specialty)}</span>
          <svg viewBox="0 0 24 24" className="h-3 w-3 text-slate-400" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="m6 9 6 6 6-6" />
          </svg>
          <select
            value={specialty}
            onChange={(e) => onSpecialtyChange(e.target.value)}
            aria-label="Clinical specialty"
            className="absolute inset-0 cursor-pointer opacity-0"
          >
            {SPECIALTIES.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
        </label>

        <div className="flex rounded-full bg-slate-900/5 p-0.5 dark:bg-white/10" role="group" aria-label="Translation mode">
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
                mode === m.value
                  ? 'bg-white text-ink shadow-sm dark:bg-slate-700'
                  : 'text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={onToggleAutoSwitch}
          aria-pressed={autoSwitch}
          title={autoSwitch ? 'Auto-switch speaker after each turn: on' : 'Auto-switch speaker after each turn: off'}
          aria-label="Toggle auto-switch speaker"
          className={`flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold ring-1 transition ${
            autoSwitch
              ? 'bg-teal-50 text-teal-700 ring-teal-600/25 dark:bg-teal-500/10 dark:text-teal-300 dark:ring-teal-400/30'
              : 'bg-white text-slate-500 ring-slate-900/10 hover:text-slate-700 dark:bg-slate-800 dark:text-slate-400 dark:ring-white/10 dark:hover:text-slate-200'
          }`}
        >
          <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M7 4 3 8l4 4" />
            <path d="M3 8h14" />
            <path d="m17 20 4-4-4-4" />
            <path d="M21 16H7" />
          </svg>
          <span className="hidden sm:inline">Auto</span>
        </button>

        <button
          type="button"
          onClick={onToggleTheme}
          title={dark ? 'Switch to light mode' : 'Switch to dark mode'}
          aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-slate-400 transition hover:bg-slate-900/5 hover:text-slate-600 dark:hover:bg-white/10 dark:hover:text-slate-300"
        >
          {dark ? (
            <svg viewBox="0 0 24 24" className="h-4.5 w-4.5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <circle cx="12" cy="12" r="4" />
              <path d="M12 2v2m0 16v2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M2 12h2m16 0h2M4.9 19.1l1.4-1.4m11.4-11.4 1.4-1.4" />
            </svg>
          ) : (
            <svg viewBox="0 0 24 24" className="h-4.5 w-4.5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z" />
            </svg>
          )}
        </button>

        <button
          type="button"
          onClick={onReset}
          title="New session"
          aria-label="New session"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-slate-400 transition hover:bg-slate-900/5 hover:text-slate-600 dark:hover:bg-white/10 dark:hover:text-slate-300"
        >
          <svg viewBox="0 0 24 24" className="h-4.5 w-4.5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M3 12a9 9 0 1 1 2.64 6.36M3 12V7m0 5h5" />
          </svg>
        </button>
      </div>

      {healthOk === false && (
        <div className="border-t border-rose-200 bg-rose-50 px-4 py-2 text-center text-xs font-medium text-rose-700 dark:border-rose-500/30 dark:bg-rose-950/50 dark:text-rose-300">
          OPENROUTER_API_KEY is missing — add it to <code className="font-mono">.env</code> and restart the server.
        </div>
      )}
    </header>
  )
}
