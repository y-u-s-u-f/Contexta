import { useState } from 'react'
import { SPECIALTIES, DEFAULT_SPECIALTY } from '../lib/specialties'

interface Props {
  onComplete: (specialty: string) => void
}

// Deliberately one step. The three-model verification story used to live here as a
// separate step, but someone opening the app wants to translate, not to be taught how
// the pipeline works — and EmptyState (which renders the instant this closes) already
// carries that explainer, as does the composer footer.
export default function Onboarding({ onComplete }: Props) {
  const [specialty, setSpecialty] = useState(DEFAULT_SPECIALTY)

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/30 px-4 backdrop-blur-md dark:bg-black/50">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Welcome to Contexta"
        className="onboard-enter w-full max-w-md rounded-2xl bg-white/90 p-7 shadow-2xl shadow-slate-900/15 ring-1 ring-slate-900/5 backdrop-blur-xl sm:p-8 dark:bg-slate-900/90 dark:ring-white/10"
      >
        <div className="flex flex-col items-center text-center">
          <div className="onboard-item flex h-14 w-14 items-center justify-center rounded-3xl bg-gradient-to-br from-teal-600 to-teal-800 shadow-lg shadow-teal-700/30">
            <svg viewBox="0 0 24 24" className="h-7 w-7" fill="none" stroke="white" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M3 12h4l2-5 3.5 10 2-5H21" />
            </svg>
          </div>
          <h1 className="font-brand onboard-item mt-4 text-[26px] font-semibold tracking-tight text-ink" style={{ animationDelay: '60ms' }}>
            Welcome to Contexta
          </h1>
          <p className="onboard-item mt-1.5 max-w-sm text-[13.5px] leading-relaxed text-slate-500 dark:text-slate-400" style={{ animationDelay: '120ms' }}>
            Live medical interpreting that proves every translation keeps its clinical meaning.
          </p>
        </div>

        <div className="onboard-item mt-6" style={{ animationDelay: '180ms' }}>
          <label htmlFor="onboard-specialty" className="mb-1.5 block text-[12px] font-bold text-ink">
            Your specialty
          </label>
          <select
            id="onboard-specialty"
            value={specialty}
            onChange={(e) => setSpecialty(e.target.value)}
            className="w-full rounded-xl bg-white px-3 py-2.5 text-[14px] font-semibold text-ink ring-1 ring-slate-900/10 outline-none transition hover:ring-slate-900/20 focus:ring-2 focus:ring-teal-600/50 dark:bg-slate-800 dark:ring-white/10 dark:hover:ring-white/20"
          >
            {SPECIALTIES.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
          <p className="mt-1.5 text-[11px] text-slate-400 dark:text-slate-500">
            Sharpens medical terminology. Change it anytime.
          </p>
        </div>

        <div className="onboard-item mt-7 flex justify-end" style={{ animationDelay: '240ms' }}>
          <button
            type="button"
            onClick={() => onComplete(specialty)}
            className="rounded-full bg-teal-700 px-5 py-2.5 text-[13.5px] font-semibold text-white shadow-md shadow-teal-700/30 transition hover:bg-teal-800"
          >
            Start interpreting
          </button>
        </div>
      </div>
    </div>
  )
}
