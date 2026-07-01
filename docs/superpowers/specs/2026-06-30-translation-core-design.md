# Translation Core — Design (Backend Steps 1–3)

**Date:** 2026-06-30
**Scope:** Backend steps 1–3 from `CLAUDE.md` — the translation core: Direct + Refined modes, both routed through the three-model back-translation scoring chain. No audio (STT/TTS), no MeSH lookup, no caching yet — those are steps 4–7.

## Context

Contexta Health is a live English↔French medical translation app (doctor speaks English, patient French, each reads/hears their own language). `CLAUDE.md` mandates building the backend first and locks the models, both translation modes, the isolated back-translation rule, meaning-weighted scoring, the <90% confirmation gate, and "log scores from day one."

This spec covers the first coherent, independently-valuable slice: **text in → medically-primed translation out, scored for accuracy.** It proves the core value (trustworthy medical translation with a confidence signal) before any audio or terminology layers are added. Everything downstream (audio, MeSH, cache, visit summary) builds on the session + scoring foundation defined here.

## Non-negotiables carried from CLAUDE.md

- Model B (back-translation) is a **clean, isolated call** — no original English, no session history, no shared context. Enforced by construction, not convention.
- Scoring weights **meaning over wording**; legitimate rephrasing (esp. Refined mode) must score high. Only dropped meaning / wrong medical term / altered severity·negation·dosage lowers the score.
- A translation scoring **< 90%** cannot pass silently → `status = "confirm_required"`.
- Translation and the scoring chain stay **separable** (module boundaries).
- **Everything is saved**, and accuracy scores are **logged from day one**.

## Architecture — layered modules, one FastAPI app

```
backend/
  app/
    main.py            # FastAPI app, startup, router mount
    config.py          # env-backed settings (model IDs, OpenRouter key, DB URL)
    openrouter.py      # async chat() — the ONLY OpenRouter-aware module
    translation.py     # translate(text, mode, history) -> french  (Model A prompts)
    scoring.py         # back_translate(french) + score(original, back) -> {score, reason}
    pipeline.py        # orchestrates A->B->C, applies the 90% gate, persists, returns contract
    sessions.py        # session create/get, history assembly
    models.py          # SQLAlchemy ORM models
    repository.py      # persistence interface + SQLite implementation
    api.py             # endpoints; wiring only, no business logic
  tests/
```

`pipeline.py` is the single place the chain is sequenced. Every module it calls is unit-testable with `openrouter.chat` mocked. This gives rule-#5 separability without the ops cost of real microservices.

## Data model (SQLite via SQLAlchemy, behind `repository.py`)

**`sessions`**: `id`, `source_lang` (`en`), `target_lang` (`fr`), `specialty`, `created_at`.

**`translations`**: `id`, `session_id` (fk), `mode` (`direct`|`refined`), `original`, `translation`, `back_translation`, `score` (int 0–100), `reason` (text), `status` (`ok`|`confirm_required`), `created_at`.

The `translations` table **is** the score log — no separate logging path. `reason` is always persisted, even at ≥90%. Repository interface keeps the store swappable to Postgres later (change `DATABASE_URL`).

## Translation + scoring flow

`POST /sessions/{id}/translate  { text, mode }`:

1. **Model A** — load the session's prior turns as EN→FR context, translate `text` EN→FR. Direct vs Refined selected by system prompt; both medically primed. **History = all prior turns of the session** (clinical visits are short; no windowing yet).
2. **Model B** — fresh isolated call: only the French string, prompt "translate to English." No system context, no history, no sight of the original. Isolation enforced in `scoring.py`.
3. **Model C** — compare original EN vs back-translated EN, return strict JSON `{ score: 0–100, reason: "..." }`, prompted to weight meaning over wording.
4. **Gate** — `status = "ok"` if `score >= 90` else `"confirm_required"`.
5. **Persist** the row, then return the contract.

**History rule:** **every** returned translation is appended to session history, including `confirm_required` (<90%) ones. (Decided explicitly — keep the full record; the frontend confirm-handling milestone decides what to do with unconfirmed context later.)

## API contract

```
POST /sessions                 { source_lang, target_lang, specialty } -> { id, ... }
GET  /sessions/{id}            -> session + its translations (history)
POST /sessions/{id}/translate  { text, mode }
     -> { original, translation, back_translation, score, reason, mode, status }
```

`reason` is in every payload but the frontend renders it **only** when `status == "confirm_required"` (the <90% confirmation card). At ≥90% it is logged, not shown.

## Config (env — never hardcoded)

`OPENROUTER_API_KEY`, `OPENROUTER_BASE_URL`, `MODEL_TRANSLATE`, `MODEL_BACKTRANSLATE`, `MODEL_SCORE` (all default `deepseek/deepseek-v4-flash`), `DATABASE_URL` (default `sqlite:///./contexta.db`). One model plays all three roles for this milestone; three separate keys so Model C can later swap to a stronger judge without code changes.

## Error handling (real failures only)

- OpenRouter call fails/times out → `502`, nothing persisted.
- Model C returns unparseable JSON → one retry, then `502`. **No silent default score** — a fabricated score would violate "can't pass silently."

## Testing

- Unit tests per module with `openrouter.chat` mocked.
- **B-isolation test** — assert the back-translate call receives no original text and no history (the rule most likely to regress).
- **Scoring fixture set** (per CLAUDE.md "validate against real phrases"): real EN medical phrases each paired with (a) a meaning-preserving French rephrase that must score high, and (b) a corrupted variant — dropped negation, softened severity, wrong dose — that must score low. This is the proof the scoring philosophy actually works.

## Out of scope (later steps)

STT/TTS endpoints (step 4), MeSH lookup (step 5), caching layer (step 6), session/visit-summary generation and richer session logging (step 7). Frontend is a separate track after the backend loop works.
