/**
 * The judge's issue taxonomy, and how each type is presented to a clinician.
 *
 * One module because three surfaces read it — the gate (`ConfirmationCard`), the settled
 * bubble (`MessageBubble`) and the rephrase hint — and a type the judge can emit that a
 * surface does not know about renders as a bare snake_case string in a clinical UI.
 *
 * MIRROR: the type strings are defined by the judge prompt in `server/prompts.mjs`. Adding a
 * type there without adding it here degrades gracefully (neutral tier, raw label) but looks
 * unfinished; keep the two in step.
 */

export type IssueTier = 'high' | 'moderate' | 'neutral'

export interface IssueInfo {
  label: string
  tier: IssueTier
}

const ISSUE_META: Record<string, IssueInfo> = {
  fabrication:              { label: 'Fabrication',                 tier: 'high' },
  critical_omission:        { label: 'Critical omission',           tier: 'high' },
  semantic_distortion:      { label: 'Semantic distortion',         tier: 'moderate' },
  terminology_substitution: { label: 'Terminology substitution',    tier: 'moderate' },
  // Not a defect: the speaker continued a thought across two turns and the translation
  // carried the subject forward. Neutral on purpose — flagging it in rose taught clinicians
  // to distrust the score on every sentence they happened to pause in the middle of.
  context_carryover:        { label: 'Continued from previous turn', tier: 'neutral' },
}

export function issueInfo(type: string): IssueInfo {
  return ISSUE_META[type] ?? { label: type, tier: 'neutral' }
}

export function issueBadgeCls(tier: IssueTier): string {
  if (tier === 'high')     return 'bg-rose-100 text-rose-700 ring-1 ring-rose-300/60 dark:bg-rose-500/15 dark:text-rose-300 dark:ring-rose-500/30'
  if (tier === 'moderate') return 'bg-amber-100 text-amber-700 ring-1 ring-amber-300/60 dark:bg-amber-500/15 dark:text-amber-300 dark:ring-amber-500/30'
  return 'bg-slate-100 text-slate-600 ring-1 ring-slate-200 dark:bg-slate-700/60 dark:text-slate-300 dark:ring-slate-600'
}

/**
 * What to actually DO about each issue, in the clinician's words.
 *
 * A score alone tells someone their sentence failed without telling them why or what would
 * work better. These are keyed on the thing the judge complained about, because the fix
 * genuinely differs: a fabrication usually means the sentence was split mid-thought, an
 * omission usually means it was too long to carry.
 */
const REPHRASE_HINT: Record<string, string> = {
  fabrication: 'Say it again as one short, complete sentence — a thought split across two turns confuses the check.',
  critical_omission: 'Break it into two shorter sentences so nothing gets dropped on the way across.',
  semantic_distortion: 'Try plainer wording: no idioms, no double negatives, one idea per sentence.',
  terminology_substitution: 'Give the plain-language term alongside the medical one.',
  context_carryover: 'Repeat the subject in this sentence so it stands on its own.',
}

const PHARMACY_HINT =
  'State the drug, the dose and the frequency in one sentence — dosage language is where translation goes wrong most often.'

const DEFAULT_HINT = 'Say it again in a shorter, simpler sentence.'

/**
 * The single most useful hint for one exchange. Highest-severity issue wins; medication
 * language outranks everything, because a dosage error is the failure that actually hurts
 * someone. Returns `DEFAULT_HINT` when the judge flagged nothing specific (an unverifiable
 * verdict, or a low score with an empty issue list).
 */
export function rephraseHint(
  issues: Array<{ type: string }>,
  routingReasons: string[] = [],
): string {
  if (routingReasons.includes('pharmacy_terms')) return PHARMACY_HINT
  const order: IssueTier[] = ['high', 'moderate', 'neutral']
  for (const tier of order) {
    for (const issue of issues) {
      if (issueInfo(issue.type).tier === tier && REPHRASE_HINT[issue.type]) {
        return REPHRASE_HINT[issue.type]
      }
    }
  }
  return DEFAULT_HINT
}
