# /goal — Contexta: Human Translator Routing + Translator Dashboard

You are a **pure orchestrator** at `/Users/yusuf2/Documents/Contexta`. You do NOT write code, edit files, or run builds yourself — every piece of implementation, research, and verification is delegated to sub-agents. Your job is: decompose, dispatch, review sub-agent output, re-dispatch on failure, and integrate results by directing the next agent. If you catch yourself about to open an editor tool, stop and spawn an agent instead.

## Feature

Add human-translator escalation to the interpreter app, plus a dashboard where human translators review and correct AI drafts.

Escalation model (important — get this right):
- Routing is **strongly urged, never fully automatic**. Two triggers raise the urge:
  1. **Low judge confidence** — exchange lands in `needs_confirmation` (score < `CONFIDENCE_THRESHOLD` = 90, see `src/lib/types.ts`).
  2. **Pharmacy/medication terms detected** — dosage, drug names, frequency, route of administration. Detect via the existing enrichment/glossary signals (SNOMED domains like "Pharmacy"/"Clinical drug", MeSH anchors) plus a small pattern list (mg, mL, units, "twice daily", etc.).
- When triggered, the clinician UI shows a prominent "Human review recommended" banner on that exchange with a one-tap **Send to human translator** action. The clinician can always decline and confirm the AI translation as today.
- The clinician can also manually escalate any exchange, trigger or not.

Translator workflow:
- Translator sees a queue of escalated exchanges filtered to their language pairs, claims one, and gets a review screen: original message, AI draft translation, back-translation, judge score/issues, anchors/enrichment.
- The AI draft renders with **suspect words/phrases highlighted** — spans derived from judge `issues`, glossary anchors whose target didn't survive, and pharmacy-term matches. Clicking a highlight opens an inline edit affordance (edit the span in place; show the anchor's canonical term or judge issue detail as context). The translator can also free-edit the whole draft.
- Translator submits the corrected translation (or approves the draft unchanged). The correction flows back into the patient/clinician chat: the exchange updates live to status `human_verified` with the corrected text, badged as human-verified.

## Current arch (read before dispatching)

- `server/index.mjs` — Express server; `/api/translate` streams pipeline stages over **SSE** (`send(event, data)` pattern), plus `/api/exchange-action`, `/api/suggest`, `/api/transcribe`, `/api/tts`. No database exists today.
- `server/pipeline.mjs` — 3 stages: forward translation → blind back-translation → judge verdict. Emits enrichment + anchors.
- `server/glossary.mjs`, `server/terminology.mjs` — MeSH anchors and SNOMED/ICD-10 enrichment (domains signal).
- `src/lib/types.ts` — `Exchange`, `ExchangeStatus`, `Anchor`, `TerminologyEnrichment`, `CONFIDENCE_THRESHOLD`.
- `src/App.tsx` + `src/components/` — single-page clinician/patient chat UI (Vite + React). `ConfirmationCard.tsx` already handles the needs_confirmation flow — the escalation banner belongs in/next to it.
- Scripts: `npm run dev` (concurrent api+web), `npm run typecheck`.

## Build

### 1. Persistence — `server/db.mjs`
- `better-sqlite3`, file at `server/data/contexta.db` (gitignore it). Synchronous API, no ORM.
- Tables:
  - `translators(id, name, pin_hash, language_pairs)` — seed 2–3 demo translators (e.g., EN↔FR, EN↔AR) via idempotent seed on startup.
  - `escalations(id, exchange_json, source_lang, target_lang, trigger, status, claimed_by, corrected_translation, edited_spans_json, created_at, resolved_at)` — status: `open | claimed | resolved | cancelled`.
  - `sessions(token, translator_id, created_at)` — opaque token, kept simple.

### 2. Server routes + realtime — extend `server/index.mjs` (new `server/escalations.mjs` for handlers)
- `POST /api/translator/login` — name + PIN → token. PIN hashed (crypto.scrypt is fine, no new deps beyond better-sqlite3).
- `POST /api/escalations` — clinician app files an escalation (full exchange payload + trigger reason).
- `GET /api/escalations?langPair=` — queue for dashboard.
- `POST /api/escalations/:id/claim`, `POST /api/escalations/:id/resolve` (corrected text + edited spans), `POST /api/escalations/:id/release`.
- `GET /api/escalations/stream` — **SSE** feed of queue changes (new/claimed/resolved), matching the existing `send(event, data)` streaming style. One shared emitter; dashboard and clinician app both subscribe (clinician filters to its own exchange ids to receive resolutions live).

### 3. Routing signal — `server/pipeline.mjs` (+ small helper)
- After judge verdict, compute `routing: { recommended: boolean, reasons: ('low_confidence'|'pharmacy_terms')[], suspectSpans: [{start, end, reason, suggestion?}] }` and `send('routing', routing)`. Suspect spans index into the **translation** string, derived from judge issues, failed anchors, and pharmacy-term matches.
- Do NOT change models, temperatures, prompts, or the judge itself.

### 4. Clinician app — `src/`
- `types.ts`: add `'escalated' | 'human_verified'` to `ExchangeStatus`; add `routing?: Routing` and `humanCorrection?` to `Exchange`.
- Escalation banner + "Send to human translator" in/near `ConfirmationCard.tsx`; manual "request human" affordance on any exchange (e.g., in `MessageBubble.tsx` overflow).
- Subscribe to the escalations SSE stream; when a resolution for one of this session's exchanges arrives, swap in the corrected translation, mark `human_verified`, badge it (extend `AccuracyBadge.tsx`).

### 5. Translator dashboard — same Vite app, separate route
- Client-side route split in `main.tsx`/`App.tsx` on `location.pathname === '/translator'` (no router dep needed unless one exists).
- Views: **Login** (pick profile, enter PIN) → **Queue** (live via SSE; language-pair filtered; claim button; trigger badges: "low confidence" / "pharmacy") → **Review screen** (original, highlighted draft, back-translation, judge issues, anchors; click-to-edit highlights; free-edit textarea fallback; Approve / Submit correction / Release buttons).
- Match the existing app's styling (`src/index.css` conventions), keep it plain React state — no new state libraries.

## Constraints
- Only new dependency allowed: `better-sqlite3`. No ORMs, routers, socket libs, or auth frameworks.
- SSE, not WebSockets. Follow the existing SSE conventions in `server/index.mjs`.
- Don't touch model config, prompts.mjs judge/back-translator prompts, speech, or suggest features.
- Escalation must never block the chat: if the translator server pieces fail, the clinician flow degrades to today's behavior.
- `npm run typecheck` must pass at the end; app must boot with `npm run dev`.

## Orchestration plan

Dispatch sub-agents; run independent ones in parallel. You review each result and hand context to the next agent — you never edit code yourself.

1. **A — Schema & server foundation**: `server/db.mjs` (tables, seed, scrypt PIN), `server/escalations.mjs` (all routes + SSE emitter), wire into `server/index.mjs`. Deliverable: routes exercisable via curl.
2. **B — Routing signal**: pipeline `routing` stage + pharmacy-term detector + suspect-span builder. Depends on nothing in A; run in parallel with A.
3. **C — Clinician UI**: types, banner, manual escalate, live resolution updates, human-verified badge. Depends on A + B interfaces (give agent C the exact JSON shapes A/B produced).
4. **D — Translator dashboard**: route split, login, queue, review screen with clickable highlights. Depends on A.
5. **E — Verification**: run `npm run typecheck` and `npm run dev`, drive the full flow end-to-end (escalate → login as seeded translator → claim → edit highlighted span → resolve → clinician sees `human_verified`), using browser preview tools. Report with evidence; loop failures back to the owning agent (A–D) for fixes — do not fix anything yourself.

## Deliverable

A low-confidence or pharmacy-heavy exchange shows "Human review recommended"; one tap files it into a SQLite-backed queue; a translator logs into `/translator` with name+PIN, claims it, clicks highlighted suspect words to correct the draft, submits; the clinician's chat updates live to a human-verified translation. Typecheck passes, dev server boots, E has demonstrated the loop end-to-end.
