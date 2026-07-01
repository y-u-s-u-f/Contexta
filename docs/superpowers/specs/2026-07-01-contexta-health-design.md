# Contexta Health — MVP Design

Date: 2026-07-01
Status: Approved (design provided by user in initial request; implementation decisions recorded here)

## What it is

A live, medical-specialized EN↔FR translation app for the exam room: clinician (English) and
patient (French) converse on a single shared tablet/laptop. Safety-first: every phrase is
verified by a back-translation chain and low-confidence output cannot pass silently.

## Core behaviors (from user spec)

1. **Three-model verification chain per phrase**
   - Model A translates source→target *with conversation context* and MeSH terminology anchors.
   - Model B back-translates target→source as a **fully isolated** call (no context, no
     glossary, no knowledge of the original).
   - Model C compares original vs back-translation and scores **meaning survival** 0–100.
     Rephrasing scores high; altered negation/dosage/severity/laterality/timing scores low.
2. **Confidence gate at 90%.** Score ≥90 streams through with an accuracy badge. Score <90
   renders an inline confirmation card (original, translation, back-translation, score,
   issues); the patient-facing translation stays blurred until the clinician confirms or
   discards. Discard returns the original text to the composer for rephrasing.
3. **MeSH anchoring.** Curated subset (~130 pairs) of *Le MeSH bilingue* (Inserm/NLM) embedded
   as data. Longest-match-first, word-boundary, accent-aware matching. Matched anchors are
   mandatory terminology for Model A and displayed as verified-term chips.
4. **Two modes:** Refined (natural, default) and Direct (literal). Mode is a prompt variant.
5. **Speech both ways.** Push-to-talk STT (Web Speech API, language follows active speaker)
   and TTS playback per message (speechSynthesis).
6. **Hard rule:** the app never diagnoses. No diagnostic phrasing anywhere; footer states
   "Contexta translates. It never diagnoses."

## Architecture

```
Browser (React/Vite, :5173)
  └─ POST /api/translate  (SSE stream) ──▶ Express (:3001, holds OPENROUTER_API_KEY)
                                              ├─ glossary.mjs  (MeSH anchors)
                                              ├─ prompts.mjs   (A/B/C prompt builders)
                                              ├─ pipeline.mjs  (A stream → B isolated → C judge)
                                              └─ openrouter.mjs (chat + stream helpers)
```

- SSE events: `anchors → delta* → translation → stage → backtranslation → verdict → done | error`.
- Models (env-overridable): A `anthropic/claude-sonnet-4.5`, B `google/gemini-2.5-flash`,
  C `openai/gpt-5-mini`. Different families keep the judge independent.
- Conversation context: last 6 completed exchanges, sent to Model A only.
- API key never reaches the browser; Vite dev proxies `/api`.

## UI (single shared screen)

- **Header:** wordmark, EN⇄FR pill, Refined/Direct segmented control, session reset.
- **Thread:** clinician bubbles left (teal), patient bubbles right (indigo). Each bubble shows
  the *translation prominently* (it's for the other person), original small underneath,
  accuracy ring badge, verified-term chips, TTS play, expandable back-translation detail.
- **Composer:** speaker toggle (Doctor·English / Patient·Français), textarea (placeholder in
  active language), hold-to-talk mic, send. One exchange in flight at a time.
- **Confirmation card:** amber inline card with side-by-side original/back-translation,
  issue list, Confirm & display / Discard & rephrase.
- Empty state explains the 3-step verification and offers quick-start phrases.

## Error handling

- OpenRouter failure at any stage → `error` SSE event → bubble shows error state with retry.
- Judge JSON parsed leniently (fence-stripping, brace extraction); unparseable → treated as
  low confidence (score null → confirmation card path with "verification unavailable").
- Missing API key → health check banner on load.

## Out of scope (later phases)

Interpreter escalation, EHR notes, treatment suggestions, drug/allergy cross-checks, more
language pairs, analytics, full MeSH file ingestion, auth/multi-session persistence.
