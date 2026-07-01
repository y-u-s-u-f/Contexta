# CLAUDE.md — Contexta Health

Live, medical-specialized translation so clinicians and patients who don't share a language can talk in real time. **English ↔ French** for the MVP: the doctor speaks English, the patient speaks French, and each side reads/hears their own language.

This file is the working contract for the codebase. The full product thinking lives in the MVP plan; this file is what to actually build and how. **Build the backend first, then the frontend.**

---

## Stack

- **Backend:** Python + FastAPI (async). Lives in `backend/`.
- **Frontend:** Next.js + React + Tailwind. Lives in `frontend/`.
- **LLM + speech:** everything routes through **OpenRouter** (translation, STT, TTS). No direct provider SDKs.
- **Terminology seed:** *Le MeSH bilingue* (Inserm/NLM) English↔French term set.

### Model placeholders (swap freely — never hardcode assumptions that couple to a specific model)
- **Translation:** `deepseek/deepseek-v4-flash`
- **STT:** Whisper (OpenAI, via OpenRouter) — confirm exact model ID when wiring
- **TTS:** OpenAI TTS (via OpenRouter) — confirm exact model ID when wiring

Keep model IDs in config/env, not scattered through code.

---

## Non-negotiable rules

1. **AI never states a diagnosis.** It may only suggest standard next-step treatment options *after* a clinician has entered a diagnosis (that feature is Phase 3, not MVP).
2. **The back-translation call must be a clean, isolated model call** — no access to the original English phrase and no shared context with the forward translation. If it can see the original, the score is circular and meaningless.
3. **Accuracy scoring weights meaning, not wording.** Rephrasing and synonyms should score high. Only real errors — dropped meaning, wrong medical term, altered severity/negation/dosage — should lower the score. Refined mode must never be penalized for legitimate rephrasing.
4. **MeSH-verified terms win over the model's own guess** when a match exists.
5. **Translation, STT, TTS, and the scoring chain are separable services.** Don't couple them.
6. **Log accuracy scores and cache hit/miss from day one** — this is the evidence the system improves over time.
7. **A translation scoring under 90% cannot pass silently** — it must route through the high-stakes confirmation flow (see Screens). ≥ 90% streams normally with just the accuracy badge.

---

## Backend — build this first

Directory: `backend/`. FastAPI app, async throughout.

### Core concepts
- **Session:** holds language pair, specialty/visit context, and conversation history used for context-aware translation.
- **Two translation modes**, selectable per request:
  - `direct` — literal, word-for-word, no cleanup.
  - `refined` — same meaning, natural well-formed French. This is the recommended default.
- **Three-model accuracy chain** (runs for both modes):
  1. Model A: English → French, *with* full session context.
  2. Model B: French → English, **fresh call, no shared context or memory of the original**.
  3. Model C: compares original English vs. back-translated English, returns a score prompted to weight meaning over wording.
  4. Score is attached to the phrase and returned to the frontend.

### Build order (backend)
1. **Text translation loop, Direct mode only** — text in → medically-primed translation out. No audio. Validate accuracy first.
2. Add **Refined mode** alongside Direct.
3. Add the **three-model back-translation + scoring chain**, tuned so meaning-preserving rephrasing scores high.
4. Add **STT and TTS** endpoints.
5. Load **Le MeSH bilingue** into a lookup table; wire it into the translation prompt as a preferred-terms source.
6. Add the **caching layer** (cache by clinic/specialty; check before calling the model), seeded with MeSH terms + starter phrase bank.
7. Add **session logging** (needed for debugging and the visit-summary feature).

### Data model note
Design the phrase cache so a human reviewer (interpreter/clinician) can later "bless" an entry **without a schema change**. Leave room for a verified/approved flag from the start.

### Data & persistence
For the MVP, **everything is saved** — full session transcripts, every translation with its Direct/Refined mode, all three-model scores, and cache entries. No retention limits or redaction yet. PHI/HIPAA-style handling (retention windows, encryption at rest, audit logs, redaction) is a later concern; just don't make architecture choices now that would make adding it painful (keep session data in one place, keep the persistence layer swappable).

---

## Frontend — build after the backend loop works

Directory: `frontend/`. Next.js + React + Tailwind. Designed for tablet/laptop in a clinical room: big touch targets, high contrast, readable at arm's length.

### Design system (every element must earn its place — no decoration)
- **Color encodes language:** light **blue = English** (doctor), light **pink = French** (patient), everywhere, consistently.
- **Neutral base:** white (light mode) / dark gray (dark mode).
- **One accent color** (deeper blue) reserved for primary actions only (mic, confirm). It's the only saturated non-language color, so "tappable" reads instantly.
- **Semantic colors** (green = high accuracy, amber = confirm-before-continuing) only for real status, never decoration.
- **Glass (frosted/blurred) is reserved for live, in-motion controls** — the bottom control bar. It signals "happening right now."
- **Solid tinted panels for anything read** — conversation panels are solid pastel, not glass, for legibility.
- **High-stakes confirmation card is plain white/solid — not glass, not tinted** — the material break signals "this one matters more" before any text is read.
- **Dark mode:** white → dark gray; pastel tints drop to low-opacity overlays; accent blue stays roughly as-is.

### Layout — split top/bottom (single shared device)
- **Top = patient panel (pink):** current translated French line, large. Minimal controls: replay-audio + expand. The patient never operates the session.
- **Bottom = doctor panel (blue):** current English line + all controls (mic, Direct/Refined toggle, phrase-bank icon). All session control lives here — enforced structurally, not by convention.
- **Live view shows the current utterance only**, not full history. History lives on the visit-summary screen.
- **Accuracy badge sits on the translation event**, not on either language bubble.

### Build order (frontend)
1. **Text translation flow end-to-end** (type/paste → translate → display) before any audio.
2. **Split-screen layout** (patient top / doctor bottom, solid tinted panels, doctor-only control bar) with static content.
3. **Expand/collapse** interaction on both panels (~300px vs ~50px; tap again snaps to even split).
4. **Speech-to-text** input (mic button, push-to-talk — not always-on).
5. **Text-to-speech** playback of the translation.
6. **Phrase bank** as static/cached content (doctor-only, from the control bar).
7. **Accuracy badge** on the translation event (color/icon from the scoring pipeline).
8. **Face-to-face 180° flip** toggle for the patient panel.
9. **Basic animation** — start with a live waveform in the control bar, nothing fancy.

---

## Screens (reference)
- **Session start** — pick patient language + visit type/specialty.
- **Live conversation** — the split-screen centerpiece above.
- **Phrase bank** — pre-translated common questions ("Any allergies?", "Rate your pain 1–10"), no live latency.
- **High-stakes confirmation** — triggered by a **low accuracy score (< 90%)**, not by phrase category. When a translation scores under 90%, something is inherently wrong with it, so it can't pass silently: the card shows original + translation + back-translation + score and requires explicit confirm before continuing. Scores ≥ 90% stream normally with just the accuracy badge. Solid white card.
- **Visit summary** — end-of-visit recap in the patient's language, exportable; holds the full conversation history.

---

## Out of scope for MVP (Phase 3 — do not build yet)
Human-interpreter escalation, EHR-ready notes, "what's next" treatment suggestions, richer sentiment-driven animation, drug/allergy cross-check, on-device privacy hardening, more language pairs, clinic analytics.

---

## Working conventions

Behavioral guidelines to reduce common LLM coding mistakes. **Tradeoff:** these bias toward caution over speed. For trivial tasks, use judgment.

### 1. Think Before Coding
**Don't assume. Don't hide confusion. Surface tradeoffs.**
Before implementing:
- State your assumptions explicitly. If uncertain, ask.
- If multiple interpretations exist, present them — don't pick silently.
- If a simpler approach exists, say so. Push back when warranted.
- If something is unclear, stop. Name what's confusing. Ask.

### 2. Simplicity First
**Minimum code that solves the problem. Nothing speculative.**
- No features beyond what was asked.
- No abstractions for single-use code.
- No "flexibility" or "configurability" that wasn't requested.
- No error handling for impossible scenarios.
- If you write 200 lines and it could be 50, rewrite it.

Ask yourself: "Would a senior engineer say this is overcomplicated?" If yes, simplify.

### 3. Surgical Changes
**Touch only what you must. Clean up only your own mess.**
When editing existing code:
- Don't "improve" adjacent code, comments, or formatting.
- Don't refactor things that aren't broken.
- Match existing style, even if you'd do it differently.
- If you notice unrelated dead code, mention it — don't delete it.

When your changes create orphans:
- Remove imports/variables/functions that YOUR changes made unused.
- Don't remove pre-existing dead code unless asked.

The test: every changed line should trace directly to the user's request.

### 4. Goal-Driven Execution
**Define success criteria. Loop until verified.**
Transform tasks into verifiable goals:
- "Add validation" → "Write tests for invalid inputs, then make them pass"
- "Fix the bug" → "Write a test that reproduces it, then make it pass"
- "Refactor X" → "Ensure tests pass before and after"

For multi-step tasks, state a brief plan:
```
1. [Step] → verify: [check]
2. [Step] → verify: [check]
3. [Step] → verify: [check]
```

Strong success criteria let you loop independently. Weak criteria ("make it work") require constant clarification.

For translation/scoring work specifically, validate against real example phrases, not "looks right."

**These guidelines are working if:** fewer unnecessary changes in diffs, fewer rewrites due to overcomplication, and clarifying questions come before implementation rather than after mistakes.

## Licensing note
*Le MeSH bilingue* is free for non-commercial use with attribution to NLM and Inserm. Confirm terms are compatible with how the data is stored/displayed before any commercial launch.
