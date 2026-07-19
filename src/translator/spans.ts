// Parts model for suspect-span editing.
//
// Highlights stay anchored to the ORIGINAL AI draft: we cut the original
// translation into an immutable sequence of parts (plain text runs + suspect
// spans) exactly once. Edits mutate only a span part's `current` text; the
// working draft is derived by joining `current` values. Because offsets are
// never recomputed against the edited string, later untouched spans always
// highlight correctly no matter what earlier edits did to the text length.
import type { SuspectSpan } from '../lib/types'

export interface TextPart {
  kind: 'text'
  text: string
}

export interface SpanPart {
  kind: 'span'
  span: SuspectSpan // original descriptor — offsets index into the ORIGINAL draft
  original: string // original span text (translation.slice(start, end))
  current: string // working text after any applied edit
  edited: boolean
}

export type Part = TextPart | SpanPart

/** Split the original translation into parts. Invalid or overlapping spans are dropped. */
export function buildParts(translation: string, spans: SuspectSpan[]): Part[] {
  const sorted = spans
    .filter(
      (s) =>
        Number.isInteger(s.start) &&
        Number.isInteger(s.end) &&
        s.start >= 0 &&
        s.end > s.start &&
        s.end <= translation.length,
    )
    .sort((a, b) => a.start - b.start)

  const parts: Part[] = []
  let cursor = 0
  for (const span of sorted) {
    if (span.start < cursor) continue // overlaps the previous span — drop
    if (span.start > cursor) parts.push({ kind: 'text', text: translation.slice(cursor, span.start) })
    const text = translation.slice(span.start, span.end)
    parts.push({ kind: 'span', span, original: text, current: text, edited: false })
    cursor = span.end
  }
  if (cursor < translation.length) parts.push({ kind: 'text', text: translation.slice(cursor) })
  return parts
}

/** Derive the working draft from the parts. */
export function joinParts(parts: Part[]): string {
  return parts.map((p) => (p.kind === 'text' ? p.text : p.current)).join('')
}

/** Edited spans to submit with the correction — ORIGINAL offsets, per the server contract. */
export function collectEditedSpans(parts: Part[]): SuspectSpan[] {
  return parts
    .filter((p): p is SpanPart => p.kind === 'span' && p.edited)
    .map((p) => ({
      start: p.span.start,
      end: p.span.end,
      reason: p.span.reason,
      ...(p.span.suggestion !== undefined ? { suggestion: p.span.suggestion } : {}),
    }))
}
