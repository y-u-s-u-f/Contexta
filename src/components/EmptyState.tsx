import type { Speaker } from '../lib/types'

interface Props {
  onQuickPhrase: (text: string, speaker: Speaker) => void
}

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

const QUICK_PHRASES: { text: string; speaker: Speaker }[] = [
  { text: 'Where exactly does it hurt, and when did it start?', speaker: 'clinician' },
  { text: 'Are you allergic to any medication, such as penicillin?', speaker: 'clinician' },
  { text: "J'ai des douleurs à la poitrine depuis hier soir.", speaker: 'patient' },
  { text: 'Je prends des anticoagulants deux fois par jour.', speaker: 'patient' },
]

export default function EmptyState({ onQuickPhrase }: Props) {
  return (
    <div className="flex flex-col items-center px-2 pt-10 pb-6 text-center">
      <div className="flex h-16 w-16 items-center justify-center rounded-3xl bg-gradient-to-br from-teal-600 to-teal-800 shadow-lg shadow-teal-700/30">
        <svg viewBox="0 0 24 24" className="h-8 w-8" fill="none" stroke="white" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M3 12h4l2-5 3.5 10 2-5H21" />
        </svg>
      </div>

      <h1 className="font-brand mt-5 text-[32px] font-semibold tracking-tight text-ink">Every word, verified.</h1>
      <p className="mt-2 max-w-md text-[14.5px] leading-relaxed text-slate-500 dark:text-slate-400">
        Contexta interprets live between you and your patient — across the languages you choose — and proves that each
        translation keeps its clinical meaning.
      </p>

      <div className="mt-8 grid w-full max-w-2xl gap-3 sm:grid-cols-3">
        {STEPS.map((step, i) => (
          <div key={step.title} className="rounded-2xl bg-white/80 px-4 py-4 text-left ring-1 ring-slate-900/5 dark:bg-slate-800/80 dark:ring-white/10">
            <span className="flex h-6 w-6 items-center justify-center rounded-full bg-teal-50 text-[11px] font-bold text-teal-700 ring-1 ring-teal-600/20 dark:bg-teal-500/10 dark:text-teal-400 dark:ring-teal-400/20">
              {i + 1}
            </span>
            <p className="mt-2 text-[13.5px] font-bold text-ink">{step.title}</p>
            <p className="mt-0.5 text-[12px] leading-relaxed text-slate-500 dark:text-slate-400">{step.desc}</p>
          </div>
        ))}
      </div>

      <p className="mt-8 text-[10.5px] font-bold tracking-[0.18em] text-slate-400 uppercase dark:text-slate-500">Try a phrase</p>
      <div className="mt-3 flex max-w-2xl flex-wrap justify-center gap-2">
        {QUICK_PHRASES.map((p) => (
          <button
            key={p.text}
            type="button"
            onClick={() => onQuickPhrase(p.text, p.speaker)}
            className={`rounded-full px-3.5 py-2 text-[12.5px] font-medium ring-1 transition hover:-translate-y-0.5 hover:shadow-md ${
              p.speaker === 'clinician'
                ? 'bg-teal-50 text-teal-800 ring-teal-600/20 hover:shadow-teal-600/10 dark:bg-teal-500/10 dark:text-teal-300 dark:ring-teal-400/25'
                : 'bg-indigo-50 text-indigo-800 ring-indigo-600/20 hover:shadow-indigo-600/10 dark:bg-indigo-500/10 dark:text-indigo-300 dark:ring-indigo-400/25'
            }`}
            lang={p.speaker === 'clinician' ? 'en' : 'fr'}
          >
            {p.text}
          </button>
        ))}
      </div>

      <p className="mt-10 flex items-center gap-1.5 text-[11px] text-slate-400 dark:text-slate-500">
        <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M12 2 4 5v6c0 5 3.4 9.4 8 11 4.6-1.6 8-6 8-11V5l-8-3Z" />
        </svg>
        Contexta translates. It never diagnoses.
      </p>
    </div>
  )
}
