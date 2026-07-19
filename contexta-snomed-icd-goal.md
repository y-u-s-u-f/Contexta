# /goal — Contexta: SNOMED CT + ICD-10-CA Terminology Enrichment

You are an orchestrator at `/Users/yusuf2/Documents/Contexta`.

Add SNOMED CT + ICD-10-CA enrichment so every incoming message gets semantically scoped to the right medical domain. Helps translator disambiguate polysemous terms.

## Current arch
- `server/pipeline.mjs`: 3 stages — forward translation → blind back-translation → judge verdict
- `server/glossary.mjs`: Le MeSH glossary (~260 terms), EN↔FR regex matching, returns `anchors`
- `server/prompts.mjs`: builds system/user prompts for translator, back-translator, judge
- `src/lib/types.ts`: Exchange, Anchor, ContextEntry interfaces

## API creds (store in `.env`)
```
CONTEXTA_BIOONTOLOGY_KEY=1f88e4bf-05c3-4cb3-81d4-1f6ce5c6fb3a
CONTEXTA_ICD_CLIENT_ID=821a9494-c76d-453b-a627-0f727f51231e_99ac909f-8047-4b9c-8392-a6a8dd549e26
CONTEXTA_ICD_CLIENT_SECRET=S2/UZEsui9Gw0k/jraSgtKKpGn0UfZ1dv7bvSfkkROU=
```

## Build: `server/terminology.mjs`

1. **SNOMED lookup**: `GET https://data.bioontology.org/search?q={term}&ontologies=SNOMEDCT&include=prefLabel,synonym,definition&apikey={KEY}`. Return: `{conceptId, preferredTerm, synonyms, hierarchyPath[]}`. LRU cache ~500 entries.

2. **ICD-10-CA lookup**: WHO ICD-10 API. Auth: POST `https://icd.who.int/icdapi/token` with client_credentials (ClientId+ClientSecret) for Bearer token. Search: `GET https://icd.who.int/icdapi/entity/search?q={term}`. Plus ship `server/icd10-ca-supplement.json` with ~1600 Canadian extension codes.

3. **`enrichMessage(text)`**: parse text for medical terms → query SNOMED, fallback ICD-10 → longest-match wins. Return `{snomed: [{conceptId, term, hierarchyPath}], icd10: [{code, term}], domains: ["Cardiology"]}`. `domains` from highest SNOMED ancestors = the narrowing signal.

## Integration

4. **`pipeline.mjs`**: new enrichment stage after `findAnchors` but before translation: `const enrichment = await enrichMessage(text); send('enrichment', enrichment)`. Pass into translator prompt builder.

5. **`prompts.mjs`**: inject domain context into translator system prompt:
   ```
   Clinical domain context (interpret terms in this specialty context):
   - Cardiology (SNOMED: 23360407 "Myocardial infarction" / ICD-10: I21.9)
   ```

6. **`types.ts`**: Add `TerminologyEnrichment` interface (`snomed, icd10, domains` fields). Add `enrichment?: TerminologyEnrichment` to `Exchange`.

## Constraints
- SNOMED: English-only
- No heavy SDKs, just `fetch`
- Cache aggressively (LRU Map)
- Graceful fallback if APIs unavailable
- Only modify translator prompt, not judge/back-translator
- Don't touch temperature/model config/streaming

## Orchestration

Delegate to sub-agents:
1. **A** — Research NCBO BioPortal response shape + WHO ICD-10 auth. Write the fetch wrappers for `terminology.mjs`.
2. **B** — Find ICD-10-CA extension codes, produce `icd10-ca-supplement.json`.
3. **C** — Wire enrichment into `pipeline.mjs` + `prompts.mjs`.
4. **D** — Update `types.ts`, ensure `npm run typecheck` passes.

Use Claude Opus 4.8 or Sonnet 5 per subtask as needed.

## Deliverable
Every exchange flows: audio/text → ASR → **terminology enrichment** → MeSH anchors → translation (domain-narrowed) → back-translation → judge. Client gets `enrichment` field per exchange.