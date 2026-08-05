# Contexta Health — Project Context

> A background/context brief for LLMs and AI assistants working on Contexta. This
> describes what the product is, its architecture, features, data models, and
> conventions so an assistant can be productive without re-deriving everything from
> the source.

---

## 1. What Contexta is

**Contexta Health** is a live, AI-powered **medical interpreter** for clinical
consultations. A clinician and a patient who don't share a language talk through it:
each message is translated in real time, and every translation is **automatically
verified** by an independent chain of models before it's trusted. Low-confidence or
medication-sensitive exchanges can be **escalated to a human translator** who reviews
and corrects the AI draft.

The design priority is **clinical safety over fluency**: it would rather flag a
translation for human confirmation than silently pass a subtly wrong one. Negations,
dosages, units, frequencies, laterality (left/right), severity, and question-vs-statement
form must survive translation exactly.

- **Package name:** `contexta-health`, v0.1.0, private.
- **Original MVP:** EN↔FR interpreter with a 3-model verification chain.
- **Now:** any-to-any across **11 languages**, server-side speech I/O, recommended
  replies, SNOMED CT / ICD-10-CA terminology enrichment, and a human-translator
  escalation queue + dashboard.

---

## 2. Tech stack

| Layer | Choice |
|---|---|
| Frontend | React 19 + TypeScript, Vite 6, Tailwind CSS 4 (`@tailwindcss/vite`) |
| Backend | Node.js + Express 4, ES modules (`.mjs`) |
| LLM gateway | **OpenRouter** (single API for all models: translate, judge, STT, TTS, suggest) |
| Persistence | **better-sqlite3** (synchronous, no ORM), file at `server/data/contexta.db` (WAL mode) |
| Realtime | **Server-Sent Events (SSE)** — never WebSockets |
| Config | `dotenv` — secrets in `.env` |

**Dependency discipline (important constraint):** the only backend runtime deps are
`better-sqlite3`, `dotenv`, `express`, and React. No ORMs, no client-side router, no
socket libraries, no auth frameworks. New features are expected to respect this.

### Scripts
- `npm run dev` — runs API + web concurrently (`concurrently`, api on cyan / web on magenta).
- `npm run dev:api` — `node server/index.mjs` (API on port `3001`, override `API_PORT`).
- `npm run dev:web` — Vite dev server (default port 5173).
- `npm run typecheck` — `tsc --noEmit`. **Must pass at the end of any change.**
- `npm run build` — `tsc --noEmit && vite build`.

---

## 3. The translation pipeline (the core idea)

Every message flows through `server/pipeline.mjs` → `runExchange()`, which streams
stages to the client over SSE. The verification chain deliberately uses **three
different model families** so the judge never grades its own homework.

**Stages, in order:**

0. **MeSH anchors** (`findAnchors`, `server/glossary.mjs`) — curated EN↔FR medical
   glossary (~225 entries, Le MeSH bilingue). Matched terms become hard constraints the
   translator MUST honor.
1. **Terminology enrichment** (`enrichMessage`, `server/terminology.mjs`) — SNOMED CT +
   ICD-10-CA lookup to scope the message to a clinical **domain/specialty**, helping
   disambiguate polysemous terms. Never throws; degrades gracefully.
2. **Stage A — Forward translation** (streamed, token by token) via the translator model,
   with conversation context, anchors, and domain enrichment injected into the prompt.
   Temperature `0.1` in `direct` mode, `0.3` in `refined` mode.
3. **Stage B — Blind back-translation** via a *different* model. Deliberately isolated:
   **no context, no glossary, no hint it's a back-translation**. That isolation is what
   makes the verification meaningful. Temperature `0`.
4. **Stage C — Judge verdict** via a *third* model: scores 0–100 how well the clinical
   **meaning** survived the round trip, and returns typed issues. Temperature `0`.
5. **Routing signal** (`computeRouting`, `server/routing.mjs`) — deterministic, advisory
   layer that flags exchanges for human review and marks suspect character spans.

### SSE events emitted (the `send(event, data)` contract)
`anchors` → `enrichment` → `delta` (repeated, streamed tokens) → `translation` →
`stage` (`backtranslating`) → `backtranslation` → `stage` (`verifying`) → `verdict` →
`routing` → `done`. Errors emit `error`.

### The judge's issue taxonomy (from `server/prompts.mjs`)
- `fabrication` — output contains info in neither the source nor `<prior_turn>`. **Score
  capped at 30.**
- `critical_omission` — clinically relevant info dropped. **Score capped at 40.**
- `semantic_distortion` — meaning changed (lost negation, changed severity/laterality/
  timing, question↔statement). Penalized below 60 if it affects clinical decisions.
- `terminology_substitution` — plausible-but-wrong term (e.g. "heart failure" → "heart
  attack", wrong drug/dose/unit). Penalized below 60.
- `context_carryover` — the back-translation restates a subject the source omitted because
  the speaker was continuing a sentence across a pause. **Not a defect, no cap** (80–100).
- `other` — any other meaningful distortion.

Client-side labels and severity tiers for these live in `src/lib/issues.ts`; keep the two
in step. Synonyms, reordering, and register shifts are legitimate and scored high (95–100).

**The judge sees one turn of context, the back-translator sees none.** `runExchange` passes
`priorTurn` (the last same-language turn, via `priorTurnOf`) to `judgeMessages` only. Without
it, the endpointer splitting a sentence at a pause made the forward translator's legitimate
carry-over look invented, and a correct translation scored 20 with a `fabrication` flag —
constantly, in ambient mode. `backTranslatorMessages` stays blind: that isolation is what
makes the verification mean anything.

The judge prompt is hardened against prompt injection: text inside `<original>` /
`<back_translation>` / `<prior_turn>` tags is treated purely as data to score.

### Confidence gate
`CONFIDENCE_THRESHOLD = 90`. This constant is **duplicated in three places that must
stay in sync**: `src/lib/types.ts`, `server/index.mjs`, `server/routing.mjs`.
- score ≥ 90 → status `auto` (passes straight through, delivered).
- score < 90, unparseable, or `null` → status `needs_confirmation` (clinician must act).
- Judge scores are **floored, not rounded** — a fractional score fails toward the
  confirmation path. Unparseable judge output fails safe into `needs_confirmation`.

---

## 4. Models (via OpenRouter)

Defined in `server/pipeline.mjs` `MODELS`, all overridable via env vars:

| Role | Default model | Env override |
|---|---|---|
| Translator | `anthropic/claude-sonnet-4.5` | `CONTEXTA_TRANSLATOR_MODEL` |
| Back-translator | `google/gemini-2.5-flash` | `CONTEXTA_BACK_MODEL` |
| Judge | `openai/gpt-5-mini` | `CONTEXTA_JUDGE_MODEL` |
| STT (speech-to-text) | `openai/whisper-large-v3-turbo` | `CONTEXTA_STT_MODEL` |
| TTS (text-to-speech) | `google/gemini-3.1-flash-tts-preview` | `CONTEXTA_TTS_MODEL` |
| TTS voice | `Kore` (multilingual) | `CONTEXTA_TTS_VOICE` |
| Suggested replies | `deepseek/deepseek-v4-flash` | `CONTEXTA_SUGGEST_MODEL` |

`server/openrouter.mjs` wraps OpenRouter's `chat/completions`, `audio/transcriptions`,
and `audio/speech` endpoints. Token budget scales to input length (2000–8000). All model
calls honor an `AbortController` — when the client disconnects, in-flight calls abort so
you stop paying for them.

**Required env var:** `OPENROUTER_API_KEY` (translations fail without it). `/api/health`
reports whether it's set.

---

## 5. Languages (11 supported)

Defined in `server/languages.mjs` (mirrored in `src/lib/languages.ts` — keep both in
sync). **Any-to-any**: any supported language can be source or target (source ≠ target).

English, French, Spanish, Arabic, Mandarin Chinese (Simplified), Hindi, Urdu,
Portuguese, Russian, German, Turkish.

Each language carries a Whisper code and a **formal-register rule** injected into
prompts (e.g. French "vous", Spanish "usted", German "Sie", Chinese "您", Hindi "आप").
English has no formal rule.

---

## 6. Terminology enrichment (SNOMED CT + ICD-10-CA)

`server/terminology.mjs` — `enrichMessage(text)` returns
`{ snomed: [{conceptId, term, hierarchyPath[]}], icd10: [{code, term}], domains: [] }`.

- **SNOMED CT** via **NCBO BioPortal** search (`data.bioontology.org/search`), English-only,
  **exact-match only** (would rather miss a term than inject a fuzzy off-topic concept).
  Ancestor labels fetched to build a hierarchy path.
- **ICD-10** via a local supplement (`server/icd10-ca-supplement.json`, ~180 codes with
  keywords) for term→code, plus the **WHO ICD API** to enrich a code's authoritative
  title. The WHO free-text search doesn't work, so the local supplement is the term→code
  path.
- **`domains`** is the key narrowing signal — mapped from SNOMED terms/hierarchy + ICD
  titles to clinical specialties (Cardiology, Pulmonology, Gastroenterology,
  Endocrinology, Neurology, Psychiatry, Nephrology, Musculoskeletal, Dermatology,
  Infectious disease, Oncology, Obstetrics & gynecology, Hematology) via regex rules in
  `DOMAIN_RULES`.
- **Everything degrades gracefully**: 4s network timeout, LRU caches (500 entries each),
  capped fan-out (max 8 SNOMED queries/message). A missing key or failed call just skips
  that source. Enrichment is best-effort and **never throws**.
- Enrichment feeds **only the translator prompt** (domain context), never the judge or
  back-translator.

---

## 7. Human-translator escalation + dashboard

Optional feature: if the SQLite layer fails to initialize, escalation is disabled but the
translate pipeline keeps working (`server/index.mjs` imports `escalations.mjs` in a
try/catch). **Escalation must never block the chat.**

### Routing / escalation triggers (`server/routing.mjs`)
Routing is **strongly urged, never automatic**. Two triggers raise the urge:
1. **`low_confidence`** — same gate as `needs_confirmation` (score < 90 or null).
2. **`pharmacy_terms`** — dosage/drug/frequency/route language detected in the original
   OR translation (regex: `500 mg`, `5ml`, `twice daily`, `BID/TID/QID/PRN`, `par voie
   orale`, etc.) OR a medication signal from SNOMED/ICD-10 enrichment (drug-related ICD
   ranges T36–T50, Y40–Y59, Z79, F10–F19).

`computeRouting()` returns `{ recommended, reasons, suspectSpans }` where each
`suspectSpan` is a valid `[start, end)` index into the **translation** with a reason
(`pharmacy` | `anchor_mismatch` | `judge_issue`) and optional suggestion. Spans come from
pharmacy matches, glossary anchors whose target didn't survive, and judge issues that
quote a phrase found verbatim. Overlapping spans are merged. The clinician can always
decline and confirm the AI translation, or manually escalate any exchange.

**Rephrasing is the primary action on the gate, not escalation.** `ConfirmationCard` leads
with "Rephrase & try again" (wired to `discard()`, which restores the original to the
composer, re-selects the language pair and takes the caret via `focusSignal`), under a hint
chosen from the flagged issue type by `rephraseHint()` in `src/lib/issues.ts`. "Queue for a
human translator" is a secondary link beside the live presence count. The reasoning: a low
score is usually a *sentence* problem — split mid-thought, too long, idiomatic — and saying
it again plainly fixes it in seconds, where a human translator is minutes away at best and
unstaffed at worst. The rephrase block is **not** gated on `routing.recommended`; anything
reaching this card already scored below the threshold. Escalation itself is unchanged.

### Persistence (`server/db.mjs`)
Three tables, seeded idempotently on startup:
- `translators(id, name UNIQUE, pin_hash, language_pairs)` — PINs hashed with
  `crypto.scrypt` (salt:hash), verified with `timingSafeEqual`.
- `escalations(id, exchange_json, source_lang, target_lang, trigger, status, claimed_by,
  corrected_translation, edited_spans_json, created_at, resolved_at)` —
  status: `open | claimed | resolved | cancelled`.
- `sessions(token, translator_id, created_at)` — opaque UUID tokens.

**Seeded demo translators (PIN `1234`):** Marie Tremblay (en↔fr), Omar Haddad (en↔ar),
Priya Sharma (en↔hi, en↔ur, en↔fr).

### Escalation API (`server/escalations.mjs`)
- `POST /api/translator/login` — name + PIN → `{ token, translator }`.
- `POST /api/escalations` — clinician files an escalation (unauthenticated; full exchange
  + trigger). Broadcasts `escalation_created`.
- `GET /api/escalations?langPair=en-fr` — queue (open + claimed), optionally filtered by
  language pair.
- `POST /api/escalations/:id/claim` — auth'd; open → claimed. Broadcasts `escalation_claimed`.
- `POST /api/escalations/:id/release` — auth'd; claimed → open. Broadcasts `escalation_released`.
- `POST /api/escalations/:id/resolve` — auth'd; sets corrected text + edited spans.
  Broadcasts `escalation_resolved`.
- `GET /api/escalations/stream` — shared SSE feed (25s heartbeat). Both the dashboard and
  the clinician app subscribe; the clinician filters to its own exchange IDs.

Auth = `Authorization: Bearer <token>` middleware (`requireTranslator`).

### Translator dashboard (`src/translator/`)
Same Vite app, **no router**: `src/main.tsx` renders `TranslatorApp` when
`location.pathname` starts with `/translator`, otherwise `App` (the interpreter).
Files: `TranslatorApp.tsx`, `Login.tsx`, `Queue.tsx`, `Review.tsx`, `spans.ts` (span
highlighting logic), `api.ts`, `ui.tsx`, `translator.css`.

Flow: **Login** (pick profile + PIN) → **Queue** (live via SSE, language-pair filtered,
trigger badges) → **Review** (original, AI draft with clickable highlighted suspect
spans, back-translation, judge issues, anchors; click-to-edit + free-edit; Approve /
Submit correction / Release). On resolve, the clinician's chat updates live to
`human_verified` with the corrected text.

---

## 8. Other server APIs (`server/index.mjs`)

- `GET /api/health` — `{ ok, models }`; `ok` reflects whether `OPENROUTER_API_KEY` is set.
- `POST /api/translate` — the SSE pipeline endpoint (section 3). Validates: text non-empty,
  ≤4000 chars, source/target supported and different.
- `POST /api/exchange-action` — audit log of clinician `confirmed`/`rejected` overrides.
- `POST /api/suggest` — recommended next replies (`server/suggest.mjs`). Role-aware
  (clinician suggestions = follow-up questions/next steps; patient = plausible replies
  that never invent clinical facts). Silent on failure.
- `POST /api/transcribe` — Whisper STT. Takes a **raw binary body** (`Content-Type: audio/*`,
  `express.raw`, ≤10MB) with metadata in query params: `format` (webm/ogg/mp3/wav/m4a/flac/
  aac), `lang`, and optional `detect=1`. The base64 leg OpenRouter requires happens
  server-side on the received buffer. The client downsamples to 16kHz mono WAV first, so
  bodies are small. With `detect=1` the response carries `detectedLang` alongside `text` —
  but see the caveat in section 9: it is `null` in practice today.
- `POST /api/tts` — Gemini TTS → returns WAV (16-bit mono PCM @ 24kHz wrapped in a WAV
  header by `pcmToWav`).
- `POST /api/conversation-title` — short clinical title for a saved visit
  (`server/title.mjs`). Returns `{ title: string | null }`; `null` when the transcript is
  too thin or the candidate trips the PHI regex. Never surfaces an error to the user.
- `POST /api/visit-summary` — the printable bilingual take-home sheet
  (`server/handout.mjs`). Extracts the clinician's instructions, then pushes **each line
  through the same translate → blind back-translate → judge chain** the spoken turns use,
  so the printed sheet inherits the guarantee the product claims for speech. Slow by
  construction (~15-30s: up to 12 lines × 3 model calls at concurrency 4). Returns
  `{ clinicianLang, patientLang, generatedAt, dropped, items[] }`.

**Audit logging:** every exchange appends a JSONL record to `server/../logs/exchanges.jsonl`
(original, translation, back-translation, score, issues, summary, status). Best-effort.

**Input sanitization:** conversation context capped at last 6 entries / 2000 chars each;
suggestion history at last 8 (`sanitizeHistory`); visit-summary transcripts at last 40
(`sanitizeTranscript`). Only `clinician`/`patient` speakers and supported languages pass.

**Handout traceability — the load-bearing guard.** Back-translation proves
`translate(X) ≈ X`. It proves *nothing* about whether X was faithfully extracted from the
consultation in the first place. So every handout line must carry a `sourceQuote` that is a
literal, case-insensitive substring of what the **clinician** actually said (patient turns
are excluded on purpose, and turns are newline-joined so a quote cannot straddle two turns
undetected). Lines that fail are dropped and counted in `dropped`, which is surfaced to the
clinician rather than swallowed. A second, one-directional guard rejects any line naming a
drug the containing clinician turn does not — scoped to the *turn*, not the sentence
(clinicians name the drug then give the dosing) and not the whole transcript (that would let
a drug mentioned early in the visit attach itself to an unrelated later instruction). Both
guards are enforced in code, not requested in a prompt, so model drift cannot weaken them.

---

## 9. Frontend (`src/`)

Single-page React app. Entry `src/main.tsx`; main component `src/App.tsx`.

- **State** is plain React `useState`/`useRef` — no state library. The app holds an array
  of `Exchange` objects and patches them as SSE events arrive.
- **`src/lib/api.ts`** — `streamTranslate` (SSE parser with per-event callbacks),
  `createEscalation`, `openEscalationStream`, `fetchHealth`.
- **`src/lib/speech.ts`** — mic capture via `MediaRecorder`; recorded audio is sent to
  *our* server for Whisper transcription (deliberately NOT the browser Web Speech API,
  which only works in real Chrome and ships audio to Google — unsuitable for a
  clinical device). Playback uses server TTS. Recorded exchanges keep an in-memory
  `audioUrl` object URL so the clinician can replay what was dictated.
- **`src/lib/handout.ts`** — visit-summary types, `requestVisitSummary`, category ordering,
  and `deliveredTranscript()`. That last one mirrors `MessageBubble`'s `hidden` rule so the
  sheet can only ever be built from turns the patient actually received.
- **`src/lib/langid.ts`** — local, synchronous script/stopword language ID. This is the
  **primary** speaker-attribution check, not a fallback: `transcribe()` reads only
  `data.text`, and Whisper's own `language` field requires `response_format: 'verbose_json'`,
  which we deliberately do not send (changing the request shape risks the transcription path
  that already works). Script resolves zh/hi/ru/ar/ur near-certainly; the six Latin-script
  languages fall back to stopword frequency and honestly report `'low'` confidence.
- **Components:** `Header`, `EmptyState`, `MessageBubble`, `ConfirmationCard` (the
  `needs_confirmation` gate: rephrase-first, escalation secondary), `AccuracyBadge` (score/status badge,
  incl. human-verified), `Composer` (text + mic input, speaker/language selectors, swap),
  `SuggestedReplies`, `VisitSummary` + `VisitSummaryBar` (the printable take-home sheet),
  `Onboarding` (one step — the pipeline explainer belongs in `EmptyState`, not in the way of
  someone who just wants to translate).
- **Theme:** light/dark, resolved before first paint by an inline script in `index.html`
  (stored `contexta-theme` wins, else system preference).
- **Fonts:** Inter (UI), Fraunces (display), plus Noto Sans Arabic/Devanagari/SC for
  non-Latin scripts.

### Key UI behaviors
- Low-score translations stay **blurred behind the confirmation card**; a late error
  never downgrades a settled/gated exchange (`SETTLED` guard).
- Only **delivered** exchanges (`auto`, `confirmed`, `human_verified`) feed conversation
  context and suggestions (`DELIVERED` guard).
- Discarding a translation repopulates the composer with the original for editing.
- Suggestions use a sequence-number guard to drop stale responses.
- **`Exchange.spokenAt` is set only when a translation is played aloud.** Because a
  translation can be spoken before the verdict lands, an exchange can be *heard* and only
  afterwards gated. When that happens the bubble drops the blur and says so plainly: the
  blur exists to stop the patient reading unverified text over the clinician's shoulder, and
  once they have heard it, all it does is stop the one person who can act on it from reading
  what was just said in their name.
- **Ambient (hands-free) mode** is opt-in; tap-to-talk stays the default and the fallback.
  `src/lib/ambient.ts` owns the whole loop — mic, VAD, transcription, attribution, queue.
  Three things there are load-bearing and must not be "simplified":
  1. **The VAD gate is driven by polling `isSpeaking()`, never by `speak()`'s `onEnd`.** A
     stale `onEnd` from a superseded clip would release the gate partway into its successor,
     which is exactly how the mic-hears-our-own-TTS feedback loop gets in. Browser AEC
     (`MIC_CONSTRAINTS`) is a mitigation, not a guarantee — gating is mandatory.
     `setExternalOutputActive()` extends the same gate to the recorded-clip replay in
     `MessageBubble`, which is loudspeaker output the TTS path knows nothing about.
  2. **Utterances are queued, never dropped**, and delivered in FIFO order. Transcription runs
     concurrently and a `'pending'` head blocks delivery, which is what keeps speech in the
     order it was spoken when a short clip transcribes before a long one.
  3. **Audio goes to Whisper unforced** (`detect=1`). Forcing the wrong language does not fail
     loudly — Whisper emits confident pseudo-language garbage, which then flows downstream
     tagged with the language we wrongly asserted. Attribution is the alternation prior,
     corrected by `identifyLang()` over the resulting transcript.
- **Whisper never answers "I heard nothing"** — handed silence it invents a plausible
  sentence. Three seconds of *digital* silence reliably returns "Thank you.", which then
  gets translated and read aloud as a turn nobody took. Two layers stand against this and
  both are load-bearing:
  1. `src/lib/ghost.ts` — `isGhostTranscript()`, applied on **both** capture paths. Three
     tiers: platform boilerplate and decode loops drop unconditionally; bare courtesies drop
     on exact whole-string match; single filler tokens drop only when the VAD reports the clip
     was mostly silence. Consent tokens ("yes"/"no" and translations) are in **no** tier at
     any threshold — a dropped "No." is a clinical event. Every test matches the whole
     normalized transcript, never a substring, so a courtesy inside a real sentence is safe.
  2. `voicedMsOf()` in `speech.ts` — tap-to-talk has no VAD, so the decoded clip is measured
     before upload and an empty press returns without a network call at all. The bar is
     deliberately low (150ms): a clip with no speech measures 0ms, and the threshold only
     governs how much real speech it could take with it.

  Ambient additionally drops gate-cut segments under `GATE_ECHO_MAX_VOICED_MS` — our own TTS
  caught leaking through AEC in the 50ms before `pollGate` closed. Every drop logs
  `[ghost] dropped` with the VAD's own numbers; that is how the thresholds get tuned.
- **Translation is concurrent; only playback is serial.** These were conflated originally —
  ambient mode was half-duplex end to end, so the room's second sentence waited on the first
  sentence's whole round trip (translate → back-translate → judge → synthesize → play) before
  its own translation could even start, and the backlog compounded with every exchange. Now
  every utterance starts its own pipeline the moment it is transcribed (`App.submit` has no
  busy guard; `pending` is a count, not a boolean), and `src/lib/playback.ts` serialises the
  one thing that genuinely cannot overlap — the loudspeaker. Consequences worth knowing:
  - A read-aloud slot is **reserved at submit time**, not when the translation lands, so turn 2
    finishing first does not let it speak before turn 1. An unfilled head blocks, bounded by
    `HEAD_STALL_MS` so a hung stream cannot mute the rest of the visit.
  - The queue holds **one `setExternalOutputActive` lease for the whole run**, not one per
    clip, so the VAD gate cannot open in the gap between two clips.
  - Queued-but-unspoken translations are **prefetched** (`prefetchSpeech`), so "next" starts on
    a timer rather than a TTS round trip.
  - `spokenAt` is recorded when the clip starts, and `onVerdict` now reads it: a turn flagged
    while still *queued* is cancelled rather than spoken, and falls back to the ordinary
    confirmation gate. Speaking ahead of the verdict is a trade we accept when it has already
    happened, not one we go looking for.
  - `CONTEXTABLE` (not `DELIVERED`) supplies conversation context, because the turn before this
    one is usually still mid-pipeline and a reply translated without its question is exactly
    what the context window exists to prevent.
- **The captured original is click-to-edit, and editing re-runs the chain in place.** Ambient
  transcription gets a drug name, a number or a negation wrong often enough that this is the
  first thing a clinician reaches for. `runTranslation()` is split out of `submit()` so an
  edit drives the identical pipeline against the existing exchange rather than appending a new
  turn at the bottom, detached from what it answered (`retry` now works the same way). Position,
  timestamp and source audio survive the edit; the replaced text is kept in `Exchange.editedFrom`
  and shown under the bubble, because a transcript that silently swaps in a corrected sentence
  is no longer a record of what was said. Verdict, score, back-translation and escalation are
  cleared — none of them were about the new sentence. Editing is blocked only while a human
  translator holds the turn. A per-id `runSeqRef` generation stops the aborted stream from
  writing over its replacement.
- **Reading aloud is stoppable and switchable off** — "Silence" drops the current clip and the
  backlog; the speaker toggle (persisted as `contexta-auto-speak`) stops future turns being
  spoken at all, without touching translation, the transcript or verification. Manual play on a
  bubble stops the queue first: two voices at once is the one thing that must never happen.
- **`VAD_TUNING.SILENCE_HANGOVER_MS` is 1400ms**, not the original 900. It was short because it
  used to be the biggest term in perceived latency; concurrency moved that cost off the
  critical path, and being cut off at a natural pause is worse than a slightly later start —
  a truncated utterance is not a slower translation, it is a different sentence.
- **Session titles** are generated in two passes (at 3 and 8 delivered turns, debounced) and
  then locked. A manual rename locks them permanently — enforced in the DB via
  `title_source`, not in client state, because the tab that renamed isn't necessarily the tab
  that regenerates.

---

## 10. Core data model (`src/lib/types.ts`)

**`ExchangeStatus`:** `translating` → `backtranslating` → `verifying` →
`auto` | `needs_confirmation` → (`confirmed` | `rejected`) | (`escalated` →
`human_verified`) | `error`.

Key interfaces: `Exchange` (the central object — original, translation, backTranslation,
score, issues, summary, anchors, `enrichment?`, `routing?`, `humanCorrection?`, status,
mode, audio fields), `Issue`, `Anchor`, `TerminologyEnrichment`, `SuspectSpan`, `Routing`,
`Escalation`, `ContextEntry`, `HistoryEntry`. Speakers: `clinician` | `patient`. Modes:
`refined` (natural, fluent — default) | `direct` (literal).

---

## 11. Conventions & constraints for contributors (human or AI)

- **SSE, not WebSockets.** Follow the existing `send(event, data)` streaming style.
- **Keep `CONFIDENCE_THRESHOLD = 90` in sync** across `types.ts`, `index.mjs`, `routing.mjs`.
- **`server/languages.mjs` mirrors `src/lib/languages.ts`** — edit both.
- **Don't touch model config, temperatures, or the judge/back-translator prompts** unless
  that's explicitly the task — the verification chain's integrity depends on the judge and
  back-translator staying blind/independent.
- **Fail safe:** anything that can't be verified should land in `needs_confirmation`, not
  pass silently. Optional features (escalation, enrichment, suggestions) must degrade
  gracefully and never break the core translate flow.
- **Minimal dependencies.** Only `better-sqlite3` was added for escalation; no new heavy
  deps expected.
- **`npm run typecheck` must pass** and the app must boot with `npm run dev` before a
  change is done.
- **No PHI in titles.** Session titles are auto-generated clinical noun phrases and are
  deliberately never patient identifiers. There is no name or health-card field anywhere in
  the product; `server/title.mjs` additionally kills any candidate matching a digit-run /
  phone-shaped regex. Titles are persisted and listed indefinitely, so a leak there is
  permanent. Don't add an identifier field "just for the demo".
- Secrets live in `.env` (`OPENROUTER_API_KEY`, `CONTEXTA_BIOONTOLOGY_KEY`,
  `CONTEXTA_ICD_CLIENT_ID`, `CONTEXTA_ICD_CLIENT_SECRET`). Optional model overrides:
  `CONTEXTA_TITLE_MODEL` (default `deepseek/deepseek-v4-flash`) and `CONTEXTA_HANDOUT_MODEL`
  (default `MODELS.translator`). `server/data/` (the SQLite DB) and `logs/` are gitignored.

---

## 12. File map (quick reference)

```
server/
  index.mjs          Express app, all HTTP/SSE routes, audit log, WAV wrapper
  pipeline.mjs       runExchange() — the 3-stage verification chain + MODELS
  prompts.mjs        translator / back-translator / judge prompt builders
  glossary.mjs       Le MeSH EN↔FR anchor glossary (~225 entries) + findAnchors
  terminology.mjs    SNOMED CT + ICD-10 enrichMessage() (BioPortal + WHO + local)
  icd10-ca-supplement.json   ~180 ICD-10-CA codes with keywords
  routing.mjs        computeRouting() — human-review triggers + suspect spans
  escalations.mjs    escalation REST routes + shared SSE broadcaster
  db.mjs             better-sqlite3 schema, PIN hashing, demo seed
  languages.mjs      11-language config (mirror of src/lib/languages.ts)
  suggest.mjs        suggestReplies() — recommended next turns
  title.mjs          generateTitle() — auto clinical session titles + PHI guard
  handout.mjs        buildVisitSummary() — printable take-home sheet, verified per line
  openrouter.mjs     OpenRouter chat/STT/TTS wrappers
src/
  main.tsx           entry; path-based split App vs TranslatorApp
  App.tsx            interpreter UI + state orchestration
  index.css          Tailwind + theme
  components/        Header, EmptyState, MessageBubble, ConfirmationCard,
                     AccuracyBadge, Composer, SuggestedReplies, Onboarding,
                     VisitSummary, VisitSummaryBar
  lib/
    types.ts         Exchange + all shared types, CONFIDENCE_THRESHOLD
    languages.ts     language list (mirror of server)
    api.ts           streamTranslate SSE client, escalation client, health
    speech.ts        mic capture + server STT/TTS
    handout.ts       visit-summary client + deliveredTranscript()
    vad.ts           main-thread wrapper around the VAD worklet
    vad-processor.js AudioWorkletProcessor — energy VAD + endpointing (invisible to tsc)
    langid.ts        local script/stopword language ID for speaker attribution
    ambient.ts       useAmbient() — hands-free capture: VAD, queue, attribution, gating
    playback.ts      serial read-aloud queue (ordering, prefetch, TTS gate lease)
  translator/        dashboard: TranslatorApp, Login, Queue, Review, spans, api, ui
```
