# Contexta — Product Brief for the Landing Page Designer

> **Purpose of this document.** Everything a designer needs to *understand* Contexta
> before designing its marketing/landing page. This is reference material only — it
> describes what the product is, who it's for, how it works, and the facts and language
> that surround it. It does **not** prescribe how the page should look or be structured;
> those decisions are yours.

---

## 1. The one-liner

**Contexta is a live medical interpreter that proves every translation kept its clinical meaning.**

A clinician and a patient who don't share a language talk through Contexta. Each message is
translated in real time — and every translation is automatically double-checked by
independent AI models before it's trusted. When a translation is uncertain or touches
something safety-critical (like a medication dose), Contexta can route it to a human
translator who reviews and corrects it.

The product's brand name in-app is **Contexta Health**.

---

## 2. The problem it exists to solve

In healthcare, a mistranslated word isn't an inconvenience — it can be dangerous. A lost
"not," a flipped "left/right," a wrong dose, or a "heart failure" that becomes "heart
attack" can change a clinical decision.

Today, clinicians facing a language barrier rely on:
- **Ad-hoc interpreters** (family members, bilingual staff) — often unavailable, untrained,
  and error-prone, especially with medical terms.
- **Phone/video human interpreter lines** — accurate but slow, expensive, and not always
  available for the language or moment needed.
- **Generic machine translation** (e.g. consumer translation apps) — fast and free, but
  gives you *no signal* about whether the translation is actually right. It reads fluently
  even when it's wrong, which is the most dangerous failure mode in medicine.

Contexta's premise: general-purpose translation is fast but unaccountable; human
interpreters are accountable but scarce. Contexta aims to give the **speed of machine
translation with a built-in proof of accuracy**, and a human safety net for the moments
that need one.

---

## 3. Who it's for

- **Primary users — front-line clinicians:** physicians, nurses, and allied health staff
  in hospitals, clinics, emergency departments, pharmacies, and community health settings
  who see patients they don't share a language with.
- **Patients** with limited proficiency in the clinician's language — they speak and read
  in their own language throughout the conversation.
- **Human medical translators/interpreters** — a second audience who work *inside* the
  product, reviewing and correcting AI drafts that were flagged for human attention (see
  §7). They have their own dedicated screen.
- **Health systems / administrators** — the people who would buy or approve Contexta,
  motivated by patient-safety, equity-of-care, and language-access compliance.

The product's original build and demos are centred on **Canada** (English ↔ French, plus
Canadian medical coding standards), which is a relevant regional anchor.

---

## 4. How it works — the core idea (the "verification chain")

This is the heart of the product and its single most important differentiator. It's worth
understanding well because it *is* the story.

Every message a user sends goes through a chain of **three different AI models**, each from
a different family, so no model ever "grades its own homework":

1. **Translate** — the message is translated into the other language, using medical context
   and a verified glossary of clinical terms.
2. **Back-translate** — a *second, completely independent* model translates the result back
   into the original language. It works **blind**: it's given no context and isn't even
   told it's checking a translation. That isolation is what makes the check meaningful.
3. **Verify** — a *third* model compares the original message with the blind back-translation
   and scores, from 0 to 100, how well the **clinical meaning** survived the round trip. It
   flags specific problems (a dropped negation, a changed dose, a wrong term, invented
   information, and so on).

If the score is high, the translation passes through and is delivered. If it's below the
confidence bar, Contexta **holds it and asks the clinician to confirm** before it's trusted
— it won't silently pass a translation it isn't sure about.

In-product this is described to users in three words: **Translate → Back-translate → Verify.**

The guiding principle behind all of it: **clinical safety over fluency.** Contexta would
rather flag a translation for a human than let a subtly wrong one through. Things that must
survive translation *exactly*: negations, dosages, units, frequencies, left-vs-right
(laterality), severity, and whether something was a question or a statement.

---

## 5. What Contexta does — feature set

- **Live, two-way interpretation** between a clinician and a patient, by text or by voice.
- **Voice in and voice out** — users can speak into it (speech-to-text) and have
  translations read aloud (text-to-speech), in either language.
- **A verified accuracy score on every single translation** — shown as a badge (e.g.
  "Meaning verified," with a 0–100 score and an "independent back-translation check" label).
- **A confirmation step for low-confidence translations** — uncertain translations are held
  back for the clinician to confirm rather than delivered automatically.
- **Verified terminology anchors** — key medical terms are pinned to a curated bilingual
  medical glossary so they can't drift in translation (shown as small pills, e.g.
  `twice a day → deux fois par jour`).
- **Clinical-domain awareness** — incoming messages are matched against standard medical
  terminologies (SNOMED CT and ICD-10) to detect the specialty/topic (e.g. Cardiology,
  Hematology, Oncology) and translate ambiguous terms in the right clinical context.
- **Specialty scoping** — the clinician can set their specialty so terminology lands in the
  right field.
- **Recommended replies** — context-aware suggested next things to say (follow-up questions
  for the clinician; plausible replies for the patient), which never invent clinical facts.
- **Human-translator escalation** — one tap sends a flagged exchange to a real human
  translator for review, without interrupting the conversation (see §7).
- **Two translation styles** — a natural/fluent mode ("Refined," the default) and a literal
  mode ("Direct").
- **Light and dark appearance.**

---

## 6. What makes it different (the differentiators worth emphasizing)

1. **Proof, not just output.** Most translation tools give you an answer and no way to know
   if it's right. Contexta gives you an answer *plus an independent verification score for
   every message.* This is the central claim.
2. **Independent, blind cross-checking.** The verification is done by different models that
   don't share context — a genuine second opinion, not the same model marking itself.
3. **Fails safe.** Uncertain translations are stopped and surfaced for confirmation instead
   of being delivered silently. Safety is the default behavior, not an add-on.
4. **A human safety net, built in.** For the highest-stakes moments, a real human translator
   can review and correct the AI — the product blends automation with human accountability.
5. **Built for medicine specifically.** Verified medical glossary, SNOMED CT / ICD-10
   terminology, specialty context, and a deliberate focus on the details that carry clinical
   risk (dose, negation, laterality).
6. **Purpose-built for the clinical setting.** For example, audio is processed through
   Contexta's own pipeline rather than a consumer browser's speech service — a deliberate
   choice for a clinical tool.

---

## 7. The human-in-the-loop (a distinct, demo-worthy feature)

Contexta is not "AI replaces interpreters." It's "AI does the routine work and escalates the
risky parts to humans." Two things raise the recommendation to send an exchange to a human:

- **Low confidence** — the verification score came back below the bar.
- **Medication / pharmacy content** — the message involves drug names, doses, frequencies,
  or routes of administration (safety-critical by nature).

The recommendation is **strongly urged but never fully automatic** — the clinician is always
in control and can either confirm the AI translation or send it to a human. They can also
manually escalate any exchange.

On the other side sits the **translator dashboard**, a separate screen where human
translators log in and work:
- A **live queue** of flagged exchanges, filtered to the language pairs they handle, each
  tagged with why it was flagged ("low confidence," "pharmacy") and its AI score.
- A **review screen** showing the original message, the AI's draft translation, the blind
  back-translation, the verification score and specific issues, and the terminology anchors.
- The AI draft renders with the **suspect words highlighted** — the translator can click a
  highlighted phrase to correct it in place (with the AI's suggested fix offered), or free-
  edit the whole thing.
- When the translator submits a correction, it flows **back into the clinician's
  conversation live**, now marked as human-verified.

This closes the loop: AI handles volume and speed; humans handle the moments that need a
person, and their correction is delivered back into the live conversation.

---

## 8. Languages & specialties (scope facts)

**Languages — 11 supported, any-to-any** (any supported language can be the source or the
target):

English, French, Spanish, Arabic, Mandarin Chinese (Simplified), Hindi, Urdu, Portuguese,
Russian, German, Turkish.

Contexta also respects the **formal/polite register** appropriate to each language (e.g.
French *vous*, Spanish *usted*, German *Sie*, Chinese 您, Hindi आप) — a patient is always
addressed formally.

**Clinical specialties** the product scopes terminology to: General practice, Cardiology,
Pulmonology, Gastroenterology, Endocrinology, Neurology, Psychiatry, Nephrology,
Rheumatology/Orthopedics, Dermatology, Infectious disease, Oncology, Obstetrics &
gynecology, Hematology.

---

## 9. Credibility anchors (standards & rigor)

These are real, recognized standards the product is built on — useful for conveying
seriousness and trustworthiness:

- **SNOMED CT** — the most comprehensive clinical terminology in the world; Contexta uses it
  to identify medical concepts and their context.
- **ICD-10** (with a Canadian, ICD-10-CA, supplement) — the international standard for
  classifying diseases and health conditions.
- **MeSH (Medical Subject Headings)** — the basis of Contexta's curated bilingual medical
  glossary ("Le MeSH bilingue" for English↔French).
- **Independent AI verification** using multiple frontier model families for the
  translate / back-translate / judge roles.

(These are backend facts about how the product achieves accuracy; they signal that the
accuracy claim is engineered, not marketing.)

---

## 10. Safety posture & important guardrails

- **Contexta translates — it never diagnoses.** This exact line appears in the product. The
  tool is an interpreter, not a clinical decision-maker or a source of medical advice.
- It is a **safety-first interpreter**: it prefers to flag uncertainty rather than hide it.
- **Claims to keep truthful:** Contexta improves accuracy and adds verification and a human
  safety net; it does not claim to be error-free, and it is an aid to clinicians, not a
  replacement for professional judgment or, where required, certified human interpreters.
- The product handles sensitive health information, so **privacy and confidentiality** are
  inherent concerns for the audience (health systems will ask about them).

> Note for the designer: Contexta is an early-stage product. Avoid implying regulatory
> clearance (e.g. FDA/Health Canada approval), certification, or clinical outcomes that
> haven't been established. When in doubt about a specific claim, check with the founders.

---

## 11. The two product surfaces (what exists today)

1. **The interpreter** — the main app the clinician uses at the point of care: a live,
   chat-style conversation with the patient, voice or text, with the verification badge on
   every message. (Screenshots 03–05.)
2. **The translator dashboard** — the separate screen human translators use to review and
   correct flagged exchanges. (Screenshots 06–09.)

Both are web-based.

---

## 12. Existing brand cues (for reference, not prescription)

These are simply the choices the current product already uses. Share them so you know the
existing identity; treat them as reference, not a mandate.

- **Name:** Contexta (in-app wordmark: **Contexta** with a lighter "**HEALTH**" beside it).
- **Logo mark:** a rounded square in deep teal/green containing a white **pulse/heartbeat
  waveform** line (an ECG-style trace). It reads as "health" + "signal."
- **Tagline currently used in-product:** **"Every word, verified."**
- **Supporting product copy currently in use:**
  - "A live medical interpreter that proves every translation kept its clinical meaning."
  - "Contexta interprets live between you and your patient — across the languages you choose
    — and proves that each translation kept its clinical meaning."
  - "Contexta translates. It never diagnoses. Every phrase is verified by an independent
    back-translation."
- **Primary color:** a deep teal/green (used for the logo, primary buttons, and accents). A
  secondary indigo/violet is used to denote the *patient* side of a conversation, while
  teal denotes the *clinician* side.
- **Typography in the app:** a serif display face for headlines (giving a calm, editorial,
  trustworthy tone) paired with a clean sans-serif for UI text. Non-Latin scripts (Arabic,
  Devanagari, Chinese) are supported.
- **Overall visual tone of the current app:** clean, calm, medical, and reassuring — lots of
  white space, soft rounded cards, restrained color. The feeling it aims for is *trust and
  clarity*, not flashy tech.
- **Domain / contact (from company materials — confirm before publishing):**
  `contexta.health`, `founders@contexta.health`.

---

## 13. Business & market context (background, from the company's own materials)

Useful for tone and positioning; not necessarily for the page itself. Confirm any specific
number with the founders before publishing it.

- Contexta is an **early-stage (pre-seed/seed) startup** currently raising funding.
- It originated in an academic/health-innovation context and has an initial **Canadian**
  market focus (Ontario referenced as the beachhead market).
- The positioning centres on **patient safety and equitable language access** in healthcare
  — a real, large problem for hospitals and health systems serving multilingual populations.

---

## 14. Facts & figures at a glance

| Item | Detail |
|---|---|
| What it is | Live, verified medical interpreter (clinician ↔ patient) |
| Core mechanism | 3-model verification chain: Translate → Back-translate → Verify |
| Verification output | 0–100 "meaning survival" score on every message |
| Safety behavior | Low-confidence translations held for clinician confirmation |
| Human safety net | One-tap escalation to a human translator + review dashboard |
| Languages | 11, any-to-any (EN, FR, ES, AR, ZH, HI, UR, PT, RU, DE, TR) |
| Specialties scoped | 14 (General + 13 clinical specialties) |
| Standards used | SNOMED CT, ICD-10 (ICD-10-CA), MeSH glossary |
| Input/output | Text and voice, both directions |
| Tagline in use | "Every word, verified." |
| Hard rule | "Contexta translates. It never diagnoses." |
| Surfaces | Clinician interpreter app + translator review dashboard (both web) |

---

## 15. Mini-glossary (so the terms in the screenshots make sense)

- **Back-translation** — translating a translation back to its original language to check it.
- **Verification / meaning-survival score** — the 0–100 rating of how well clinical meaning
  survived translation.
- **Anchor / terminology anchor** — a medical term pinned to a verified bilingual glossary so
  it translates consistently (e.g. `anticoagulant → blood thinner`).
- **Enrichment / clinical domain** — the specialty/topic detected from standard medical
  terminologies to give the translation context (e.g. "Hematology").
- **Escalation** — sending an exchange to a human translator for review.
- **Suspect span** — a highlighted word or phrase in the AI draft that may be wrong and is
  worth a human's attention.
- **Clinician / Patient** — the two roles in a conversation; the app color-codes them (teal
  for clinician, indigo for patient).

---

## 16. Screenshot index (in `./screenshots/`)

Captured from the running product, desktop width. Use as accurate reference for what the
product actually looks like and does.

| File | What it shows |
|---|---|
| `01-onboarding-verification-chain.png` | The welcome screen explaining Translate → Back-translate → Verify. |
| `02-onboarding-specialty.png` | Setting a clinical specialty so terminology is scoped. |
| `03-home-hero-every-word-verified.png` | The interpreter's home/empty state with the "Every word, verified." headline, the 3-step explainer, language pair, and speaker roles. |
| `04-verified-translation.png` | A completed translation (EN→FR) with a "Meaning verified" 100 score, a terminology anchor, and a SNOMED concept tag. |
| `05-bilingual-conversation.png` | A two-turn clinician↔patient conversation showing verified badges, anchors, a detected clinical domain (Hematology), and recommended replies. |
| `06-translator-signin.png` | The human translator sign-in screen. |
| `07-escalation-queue.png` | The translator's live queue of flagged exchanges with trigger badges (Manual, Low confidence, Pharmacy) and scores. |
| `08-human-review-highlighted.png` | The review screen: original vs. AI draft with suspect words highlighted, the blind back-translation, and the specific verification issues. |
| `09-correct-in-place.png` | Clicking a highlighted suspect phrase to correct it in place, with the AI's suggested fix offered. |

*(The escalation examples in screenshots 07–09 are illustrative demo data created to show
the feature — e.g. a dosing-frequency error and a flipped left/right — not real patient
data.)*

---

## 17. If you take one thing from this document

Contexta's whole identity rests on a single, unusual promise for a translation product:
**you can see that it's right.** Not "fast translation," not "AI translation" — *verified*
translation, with a human backstop, built for the one setting where a wrong word matters
most. Everything else supports that promise.
