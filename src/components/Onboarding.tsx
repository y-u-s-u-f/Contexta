import { useState } from 'react'
import { SPECIALTIES, DEFAULT_SPECIALTY } from '../lib/specialties'

interface Props {
  onComplete: (specialty: string) => void
}

// Mirrors EmptyState's verification chain so onboarding messaging stays consistent.
const STEPS = [
  {
    title: 'Translate',
    desc: 'Context-aware medical translation with verified terminology anchors.',
  },
  {
    title: 'Back-translate',
    desc: 'A second, fully isolated model translates it back — blind.',
  },
  {
    title: 'Verify',
    desc: 'A third model scores meaning survival. Under 90%, you confirm first.',
  },
]

export default function Onboarding({ onComplete }: Props) {
  const [step, setStep] = useState(0) // 0 = how it works, 1 = specialty
  const [specialty, setSpecialty] = useState(DEFAULT_SPECIALTY)

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/30 px-4 backdrop-blur-md dark:bg-black/50">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Welcome to Contexta"
        className="onboard-enter w-full max-w-lg rounded-2xl bg-white/90 p-7 shadow-2xl shadow-slate-900/15 ring-1 ring-slate-900/5 backdrop-blur-xl sm:p-8 dark:bg-slate-900/90 dark:ring-white/10"
      >
        <div className="flex flex-col items-center text-center">
          <div className="onboard-item flex h-14 w-14 items-center justify-center rounded-3xl bg-gradient-to-br from-teal-600 to-teal-800 shadow-lg shadow-teal-700/30">
            <svg viewBox="0 0 24 24" className="h-7 w-7" fill="none" stroke="white" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M3 12h4l2-5 3.5 10 2-5H21" />
            </svg>
          </div>
          <h1 className="font-brand onboard-item mt-4 text-[26px] font-semibold tracking-tight text-ink" style={{ animationDelay: '60ms' }}>
            {step === 0 ? 'Welcome to Contexta' : "Tell us your specialty"}
          </h1>
          <p className="onboard-item mt-1.5 max-w-md text-[13.5px] leading-relaxed text-slate-500 dark:text-slate-400" style={{ animationDelay: '120ms' }}>
            {step === 0
              ? 'A live medical interpreter that proves every translation kept its clinical meaning.'
              : 'We scope terminology to your field so translations land in the right clinical context.'}
          </p>
        </div>

        {step === 0 ? (
          <div className="mt-6 grid gap-2.5">
            {STEPS.map((s, i) => (
              <div
                key={s.title}
                className="onboard-item flex items-start gap-3 rounded-2xl bg-white/80 px-4 py-3 text-left ring-1 ring-slate-900/5 dark:bg-slate-800/80 dark:ring-white/10"
                style={{ animationDelay: `${180 + i * 80}ms` }}
              >
                <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-teal-50 text-[11px] font-bold text-teal-700 ring-1 ring-teal-600/20 dark:bg-teal-500/10 dark:text-teal-400 dark:ring-teal-400/20">
                  {i + 1}
                </span>
                <div>
                  <p className="text-[13.5px] font-bold text-ink">{s.title}</p>
                  <p className="mt-0.5 text-[12px] leading-relaxed text-slate-500 dark:text-slate-400">{s.desc}</p>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="mt-6 flex flex-col gap-4">
            <div className="onboard-item" style={{ animationDelay: '180ms' }}>
              <label htmlFor="onboard-specialty" className="mb-1.5 block text-[12px] font-bold text-ink">
                Clinical specialty
              </label>
              <select
                id="onboard-specialty"
                value={specialty}
                onChange={(e) => setSpecialty(e.target.value)}
                className="w-full rounded-xl bg-slate-900/5 px-3 py-2.5 text-[14px] font-semibold text-slate-700 outline-none transition focus:ring-2 focus:ring-teal-600/40 dark:bg-white/10 dark:text-slate-200"
              >
                {SPECIALTIES.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="onboard-item" style={{ animationDelay: '260ms' }}>
              <label htmlFor="onboard-notes" className="mb-1.5 block text-[12px] font-bold text-ink">
                Tell us more <span className="font-medium text-slate-400 dark:text-slate-500">(optional)</span>
              </label>
              <textarea
                id="onboard-notes"
                rows={2}
                placeholder="Tell us more about your practice (optional)"
                className="w-full resize-none rounded-xl bg-white px-3 py-2.5 text-[14px] text-slate-700 outline-none ring-1 ring-slate-900/10 transition focus:ring-2 focus:ring-teal-600/40 dark:bg-slate-800 dark:text-slate-200 dark:ring-white/10 dark:placeholder:text-slate-500"
              />
              <p className="mt-1 text-[11px] text-slate-400 dark:text-slate-500">
                Just for context — only your specialty above is saved.
              </p>
            </div>
          </div>
        )}

        <div className="mt-7 flex items-center justify-between">
          <span className="flex gap-1.5" aria-hidden>
            {[0, 1].map((i) => (
              <span
                key={i}
                className={`h-1.5 rounded-full transition-all ${
                  i === step ? 'w-5 bg-teal-600 dark:bg-teal-400' : 'w-1.5 bg-slate-300 dark:bg-slate-600'
                }`}
              />
            ))}
          </span>
          <div className="flex items-center gap-2">
            {step === 1 && (
              <button
                type="button"
                onClick={() => setStep(0)}
                className="rounded-full px-3 py-2 text-[13px] font-semibold text-slate-500 transition hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200"
              >
                Back
              </button>
            )}
            <button
              type="button"
              onClick={() => (step === 0 ? setStep(1) : onComplete(specialty))}
              className="rounded-full bg-teal-700 px-5 py-2.5 text-[13.5px] font-semibold text-white shadow-md shadow-teal-700/30 transition hover:bg-teal-800"
            >
              {step === 0 ? 'Continue' : 'Get started'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
