import type { Lang } from '../lib/types'
import { dirOf } from '../lib/languages'

interface Props {
  suggestions: string[]
  lang: Lang
  accent: 'clinician' | 'patient'
  onPick: (text: string) => void
}

export default function SuggestedReplies({ suggestions, lang, accent, onPick }: Props) {
  if (suggestions.length === 0) return null
  const chipCls =
    accent === 'clinician'
      ? 'suggest-chip suggest-chip-clinician'
      : 'suggest-chip suggest-chip-patient'
  return (
    <div className="mx-auto w-full max-w-3xl px-4">
      <div
        className="flex gap-2 overflow-x-auto pb-1"
        role="listbox"
        aria-label="Suggested replies"
      >
        {suggestions.map((s, i) => (
          <button key={i} type="button" className={chipCls} onClick={() => onPick(s)}>
            <span lang={lang} dir={dirOf(lang)}>{s}</span>
          </button>
        ))}
      </div>
    </div>
  )
}
