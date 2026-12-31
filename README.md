# Contexta Health

A safety-first, medically-grounded real-time interpreter for the exam room, covering 11 languages — one that
shows its work and refuses to let a bad translation through unnoticed.

## How it works

Every phrase runs through a three-model chain (via OpenRouter):

1. **Translate** — context-aware medical translation, with verified terminology anchored to
   *Le MeSH bilingue* (Inserm/NLM).
2. **Back-translate** — a second, fully isolated model translates the result back, blind.
3. **Verify** — a third model compares the original with the back-translation and scores how
   well the *meaning* survived (0–100).

Scores ≥ 90 stream straight through with an accuracy badge. Anything below 90 (or
unverifiable) is gated behind a clinician confirmation card, with the patient-facing text
blurred until it is explicitly confirmed.

Speech works both ways: hold-to-talk speech input and text-to-speech playback
(Web Speech API — speech input works best in Chrome/Edge).

**Contexta translates. It never diagnoses.**

## Running

```bash
npm install
echo "OPENROUTER_API_KEY=sk-or-..." > .env
npm run dev        # starts the API (:3001) and the web app (:5173)
```

Optional model overrides in `.env`:

```
CONTEXTA_TRANSLATOR_MODEL=anthropic/claude-sonnet-4.5
CONTEXTA_BACK_MODEL=google/gemini-2.5-flash
CONTEXTA_JUDGE_MODEL=openai/gpt-5-mini
```

## Layout

- `server/` — Express API: SSE pipeline (`pipeline.mjs`), OpenRouter client, MeSH glossary, prompts.
- `src/` — React app: conversation thread, confirmation gate, composer with push-to-talk.
- `docs/superpowers/specs/` — design doc.
