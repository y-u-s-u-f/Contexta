// Auto-generated session titles for saved conversations.
//
// A saved visit used to be titled with the first 60 characters of the first thing
// anyone said — i.e. an opening pleasantry — which is useless for finding a visit
// later. This module produces a short clinical noun phrase ("Rash follow-up,
// topical steroid") from the delivered turns instead.
//
// Modelled on server/suggest.mjs: same cheap-fast model tier, same "never throw,
// degrade to nothing" posture. A missing title is a cosmetic loss; the client
// falls back to the SQL-computed preview, so every failure path returns null
// rather than surfacing an error.

import { chat } from './openrouter.mjs'
import { visitTitleMessages } from './prompts.mjs'

const TITLE_MODEL = process.env.CONTEXTA_TITLE_MODEL || 'deepseek/deepseek-v4-flash'

// Crude last-line PHI guard. Titles are persisted and displayed in a list, so a
// leaked health-card number, phone number or DOB would sit there indefinitely.
// The prompt already forbids identifiers; this catches the case where it doesn't
// listen. Deliberately blunt — any run of 5+ digits, or a phone/health-card-shaped
// group triple, kills the whole title. False positives (e.g. "BP 120/80" is fine,
// but "12345 steps" would not be) cost us nothing: we just skip titling this pass.
const PHI_LIKE = /\d{5,}|\d{3}[-\s.]\d{3,4}[-\s.]\d{3,4}/

const MAX_TITLE_CHARS = 60

// Defensive parse, in the spirit of parseVerdict (pipeline.mjs) and
// parseSuggestions (suggest.mjs): tolerate fences and chatter, and return null on
// anything we would not want to show a clinician.
export function parseTitle(raw) {
  if (typeof raw !== 'string') return null
  const cleaned = raw.replace(/```(?:\w+)?/g, '').trim()
  const line = cleaned.split('\n').map((l) => l.trim()).find((l) => l.length > 0)
  if (!line) return null

  const title = line
    // Surrounding quotes/backticks — models love wrapping a one-line answer.
    .replace(/^["'`“”‘’]+|["'`“”‘’]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    // A title is a noun phrase, not a sentence: drop a trailing full stop.
    .replace(/\.$/, '')
    .trim()

  // The prompt's explicit "not enough content yet" signal.
  if (!title || /^none$/i.test(title)) return null
  // Two characters cannot be a useful clinical topic; it's model noise.
  if (title.length < 3) return null
  if (PHI_LIKE.test(title)) return null

  return title.slice(0, MAX_TITLE_CHARS)
}

/**
 * Generates a short clinical title from the delivered turns. Resolves with null
 * whenever the model declines, returns something unusable, or trips the PHI guard.
 * Throws only on transport/upstream failure, which the route reports as usual.
 */
export async function generateTitle({ history, lang, signal }) {
  const raw = await chat({
    model: TITLE_MODEL,
    messages: visitTitleMessages({ history, lang }),
    // Near-deterministic: this is extraction, not writing. A title that flickers
    // between regenerations for the same conversation reads as a bug.
    temperature: 0.1,
    // Six words. The cap is generous only to leave room for a stray preamble that
    // parseTitle then discards.
    maxTokens: 200,
    signal,
  })
  return parseTitle(raw)
}
