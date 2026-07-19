# Build Prompt — Contexta Landing Page (Three.js / WebGL, Awwwards-tier)

> **How to use this prompt.** Paste it into a capable code/agent (or hand it to a WebGL
> studio) as the complete creative + technical brief for Contexta's marketing landing page.
> It is self-contained: it carries the brand facts, the signature creative concept, a
> scroll-by-scroll storyboard, the motion language, the exact tech stack, and the acceptance
> bar. Build to the standard described in §12 — anything that reads as a generic template is a
> failure. Full product reference lives in `Contexta-Brief.md`; screenshots in `./screenshots/`.

---

## 0. The mission, in one breath

Design and build a single-page marketing site for **Contexta** — a live medical interpreter
that **proves every translation kept its clinical meaning.** The site must *feel* like the
product's core promise: calm, precise, alive, and trustworthy. It should look like a
$50,000 flagship — the kind of site that wins Awwwards Site of the Day: a cinematic,
scroll-driven WebGL experience with one unforgettable signature moment, buttery 60fps
motion, impeccable typography, and restraint. Not flashy-for-its-own-sake — *inevitable.*

The emotional target: **trust you can see.** A clinician should feel "this is serious and
safe"; a designer should feel "this is the most beautiful health product I've seen."

---

## 1. Brand truth (the concept must serve this)

- **Name / wordmark:** Contexta (with a lighter "HEALTH").
- **Icon:** a rounded square holding a white **ECG / pulse waveform** line — a heartbeat
  signal. This waveform is the visual DNA of the whole site.
- **Tagline:** **"Every word, verified."**
- **The product's one idea:** a message is translated, then a *second, independent, blind*
  model translates it back, then a *third* model **scores how well the clinical meaning
  survived** (0–100). Uncertain translations are held for a human. Three words:
  **Translate → Back-translate → Verify.**
- **Guiding value:** clinical safety over fluency. It would rather flag a translation than
  let a subtly wrong one through.
- **Hard rule (must appear, must stay true):** *Contexta translates. It never diagnoses.*
- **Palette anchors:** deep **teal/emerald** (primary, "the signal"), a secondary
  **indigo/violet** (the patient voice; teal is the clinician voice), porcelain/off-white,
  and near-black ink.
- **Scope facts available for the site:** 11 languages, any-to-any; 14 clinical specialties;
  built on SNOMED CT, ICD-10, and a MeSH medical glossary.

---

## 2. The signature idea — **"The Verified Signal"**

Everything hinges on one metaphor, executed exquisitely: **a living line of light — part
ECG heartbeat, part audio waveform — that carries language across a divide and proves it
arrived intact.**

The narrative the WebGL tells, top to bottom:

1. **A word is spoken.** Glyphs from many scripts (Latin, Arabic, Devanagari, Chinese,
   Cyrillic…) drift as motes of light and gather at the left.
2. **It crosses.** The luminous waveform carries the word left→right across the viewport —
   a pulse travels the line as it passes.
3. **It's checked, blind.** A second, dimmer echo-pulse travels *backward*, right→left —
   the back-translation, deliberately isolated.
4. **It's verified.** Where the two pulses reconcile, the line blooms from teal to a clean
   **emerald**, a ring expands, and a number ticks up to **100** — *meaning verified.*

That four-beat — **carry → echo back → reconcile → verify** — is the soul of the site. It
plays in the hero, and its logic recurs (in miniature) at every section transition, so the
whole page feels like one continuous, verifying signal.

Keep it **elegant and medical, never gamer-flashy.** Think Apple × a great scientific
instrument × Awwwards, not a crypto site. Motion is slow, confident, and exact.

---

## 3. Art direction

- **Overall mood:** cinematic **dark hero** (near-black `#080B0C`–`#0C1413` with volumetric
  teal glow and porcelain text) that resolves into **light, airy, editorial content
  sections** (warm off-white `#F7F7F4`, ink `#0E1B1A`) as you scroll — dawn breaking, clarity
  arriving. The transition from dark→light should itself be a designed moment.
- **The signal color:** teal/emerald is *light*, not paint — it emits. Use bloom sparingly
  and tastefully so it glows without smearing. Verified state shifts hue teal→emerald
  `#12B886`-ish; patient/second-voice accents in indigo `#6366F1`-ish.
- **Typography:** a refined **serif display** for headlines (editorial, trustworthy, calm —
  e.g. Fraunces or similar high-contrast serif) paired with a clean **grotesque sans** for
  UI/body (e.g. Inter). Big, quiet type. Generous leading. Tabular numerals for scores.
  Ensure Arabic / Devanagari / CJK fallbacks render correctly wherever multilingual glyphs
  appear.
- **Space & restraint:** lots of negative space. One idea per viewport. Nothing decorative
  that doesn't carry meaning. The luxury is in the *calm*, the timing, and the finish.
- **Grain & depth:** a whisper of film grain / subtle dithering over the WebGL to kill
  banding in the glows and add a filmic, expensive texture. Soft depth-of-field on the hero.

---

## 4. Scroll storyboard (section by section)

Use **scroll as the timeline.** Smooth-scroll (inertia) drives a master timeline; the WebGL
scene and DOM animate in lockstep. Each section is one clear beat.

**§ Hero — "Every word, verified."**
- Full-viewport WebGL: the living waveform across the center, motes of multilingual glyphs
  gathering at the edges, ambient particulate depth, slow parallax to cursor.
- The signature four-beat (§2) plays once on load as an intro, then loops subtly/ambiently.
- Wordmark + ECG icon top-left; minimal nav; a single quiet CTA (e.g. "Request a demo").
- Headline in serif: **Every word, verified.** Sub: *A live medical interpreter that proves
  each translation kept its clinical meaning.*
- A faint **"scroll" cue** — a single descending pulse on the line.

**§ The problem — "Fluent isn't the same as right."**
- As the user scrolls, the drifting glyphs momentarily **scramble/mistranslate** — a "not"
  drops, a dose flips — rendered as a glitch in the signal (a broken waveform, a red-shifted
  micro-stutter). Text states the stakes: in medicine, a fluent-but-wrong translation is the
  dangerous failure mode. Then the signal *self-corrects* — foreshadowing verification.

**§ How it works — the verification chain (the centerpiece).**
- The hero waveform **splits into three linked lanes / nodes**: **Translate → Back-translate
  → Verify.** Scroll scrubs a pulse through them:
  - Node 1 lights teal as the word crosses.
  - Node 2 is visibly **isolated** (dimmed, walled-off, "blind") — the echo returns.
  - Node 3 **reconciles** the two and the score counts to 100; a verified ring blooms.
- Each node has a short caption. This is the money shot — give it room and the best motion.
- End on the safety rule: *below the confidence line, a human confirms first* — show the
  line dropping under a threshold and **holding** (a translation held back, glowing amber).

**§ The human safety net.**
- Visual: the held signal is handed to a **second presence** (a human). Indigo accent enters.
- Content: one tap escalates a flagged exchange to a real human translator who reviews and
  corrects the AI draft, live. Reference the queue/review flow (screenshots 07–09) — you may
  composite polished, floating product UI panels here with parallax and soft shadows.

**§ Proof / product showcase.**
- The real app, shown beautifully: floating device frames or edge-bleed panels of screenshots
  03–05 with tasteful scroll-parallax, the "Meaning verified · 100" badge called out, the
  terminology anchors and detected clinical domain highlighted with thin connector lines.

**§ Reach & rigor — the numbers.**
- Animated counters over a quiet field of the signal: **11 languages, any-to-any**; **14
  specialties**; **SNOMED CT · ICD-10 · MeSH**; **a verified score on every message.**
- Optional: a slow, elegant globe or arc-lines of the 11 languages connecting — only if it
  stays calm and on-brand (no busy "network" cliché).

**§ Close / CTA — "Translate with proof."**
- The signal converges to a single steady, verified line. Big serif closing line, the CTA,
  and the honest guardrail line: **Contexta translates. It never diagnoses.**
- Footer: wordmark, contact, minimal links. (Confirm live contact details with the founders
  before publishing.)

---

## 5. Motion & interaction language

- **Smooth scroll** with real inertia (Lenis or equivalent) — the entire experience rides on
  it. No janky native scroll.
- **Easing:** expressive but disciplined — mostly custom cubic-beziers in the
  `expo.out` / `power3-4.out` family for entrances; long, slow settles. Nothing linear,
  nothing bouncy-cute. Signature moments can run 1.2–2.4s; micro-interactions 200–400ms.
- **Everything is choreographed, nothing pops in.** Text reveals by line/word with a soft
  mask + slight y-translate + blur-to-sharp. Elements have enter/settle/idle states.
- **Cursor interaction:** the hero signal responds to the pointer — subtle attraction /
  displacement of the waveform and particles, a soft light following the cursor. Magnetic
  buttons; a tasteful custom cursor is welcome (but never at the expense of clarity).
- **Section transitions** reuse the verify-pulse as connective tissue — a pulse travels the
  line to hand off from one section to the next, so scrolling feels like one continuous
  signal rather than stacked slides.
- **Sound (optional, off by default):** a single, exquisite soft "verified" chime tied to
  the score-completes moment, with an obvious mute. Only if it elevates; never autoplay loud.
- **Restraint rule:** if an animation doesn't reinforce *carry → verify → trust*, cut it.

---

## 6. Technical stack & implementation

**Primary stack (recommended):**
- **Next.js (App Router) + TypeScript.**
- **React Three Fiber** (`@react-three/fiber`) + **drei** + **@react-three/postprocessing**
  for the WebGL layer. (Vanilla **three.js** is acceptable if the studio prefers it — the
  bar is the result, not the framework.)
- **GSAP** (+ **ScrollTrigger**) for timeline orchestration; **Lenis** for smooth scroll,
  synced to GSAP's ticker.
- **Custom GLSL shaders** for the waveform and particles (this is where the quality lives —
  do not fake it with sprites alone):
  - Waveform: a line/tube or high-segment plane displaced in the **vertex shader** by
    layered simplex/curl noise + a travelling gaussian "pulse" term; **fragment shader**
    handles the emissive teal→emerald gradient, the verify bloom mask, and soft falloff.
  - Particles/glyphs: GPU instanced points or a **GPGPU/FBO particle system** (curl-noise
    flow field) for the multilingual motes; MSDF text for crisp glyphs if real characters
    are used.
- **Postprocessing:** selective **bloom** (thresholded, gentle), subtle **depth of field**
  on the hero, faint **film grain / noise**, optional micro **chromatic aberration** at the
  edges only. Everything dialed *down* — expensive means subtle.
- **Styling:** Tailwind or CSS Modules; design tokens for the palette/typography.

**Engineering quality bar:**
- Lock to the display refresh; target **60fps** on a modern laptop, degrade gracefully on
  mobile. Use a single `requestAnimationFrame`/R3F loop; pause WebGL when offscreen/hidden
  (IntersectionObserver + `visibilitychange`).
- Instancing, merged geometry, and FBO sims over per-object overhead. Cap DPR (e.g. ≤2).
  Preload/lazy-load heavy assets; show a **crafted loader** (a single calibrating pulse that
  resolves into the hero — the loader is part of the show, not a spinner).
- Draco/KTX2 compress any models/textures. Keep initial JS lean; code-split the WebGL.

---

## 7. Responsive & mobile

- Mobile is **not** an afterthought and **not** a stripped WebGL dump. Re-choreograph for
  portrait: simplify particle counts, reduce postprocessing, keep the signature verify-pulse
  as the one hero moment, and let content sections lead. It must still feel premium at 390px.
- Touch: replace cursor-attraction with tasteful scroll- and tap-driven motion. Big tap
  targets. Test on a mid-tier phone, not just a flagship.

---

## 8. Accessibility (non-negotiable for a serious health brand)

- Honor **`prefers-reduced-motion`**: provide a fully designed reduced-motion path — the
  waveform becomes a calm static/low-motion state, section reveals become simple fades, no
  parallax, no scroll-hijack surprises. The site must be *beautiful* with motion off, too.
- Semantic HTML, real headings, keyboard-navigable, visible focus states, WCAG AA contrast
  for all text (mind the dark-hero glow vs. text legibility). WebGL is decorative — never the
  only carrier of meaning; all copy lives in the DOM and is selectable/readable by screen
  readers. Provide `aria-hidden` on the canvas and text alternatives where needed.
- Respect data-saver / low-power hints where feasible.

---

## 9. Performance budget (hold the line)

- Largest Contentful Paint feels instant; the loader masks WebGL warm-up.
- No long-task jank on scroll; keep main-thread work off the critical path (offload sims to
  the GPU).
- Graceful **WebGL fallback**: if the context fails or the device is weak, render a stunning
  static hero (a high-res still of the verified signal + the same typography) with CSS-only
  motion. The page never *breaks* — it degrades to "still gorgeous."
- Ship Lighthouse-respectable numbers; premium ≠ heavy.

---

## 10. Content & copy (use, adapt, keep truthful)

Ready-to-use lines (all consistent with the product):
- **Every word, verified.** *(hero headline)*
- *A live medical interpreter that proves every translation kept its clinical meaning.*
- *Translate. Back-translate. Verify.* *(the chain)*
- *Fluent isn't the same as right — and in medicine, that difference is the risk.*
- *A second, independent model checks the translation, blind. A third scores how well the
  clinical meaning survived.*
- *When it isn't sure, it doesn't guess — a human confirms first.*
- *One tap sends the hard cases to a real human translator, live.*
- *11 languages, any-to-any. Built on SNOMED CT, ICD-10, and a verified medical glossary.*
- **Contexta translates. It never diagnoses.** *(must appear; keep exact)*

**Claims discipline:** Contexta is early-stage. Do **not** imply FDA/Health Canada clearance,
certification, clinical-outcome proof, or "100% accurate." It adds verification and a human
safety net; it aids clinicians, it doesn't replace professional judgment. Confirm any real
statistic, customer name, or contact detail with the founders before publishing.

---

## 11. Deliverables

- A production-ready **Next.js + R3F** project: componentized, typed, commented where the
  shaders/timelines are non-obvious; environment-agnostic; deployable to Vercel.
- Clean design tokens (color, type, spacing, easing curves) centralized and documented.
- The crafted **loader**, the full **scroll storyboard** (§4), **reduced-motion** and
  **WebGL-fallback** paths, and **responsive** layouts down to 390px.
- A short README: how to run, where the shaders/timelines live, how to swap copy/screenshots,
  and the performance/a11y notes.

---

## 12. Definition of done — what "$50,000" means here

Ship only if all are true:
1. **One unforgettable signature moment** (the Verified Signal) that people will screenshot
   and share — technically real WebGL, not a video loop.
2. **Every transition is choreographed.** Nothing pops. The page feels like a single
   continuous, verifying signal from hero to footer.
3. **60fps** on a modern laptop; graceful, still-beautiful degradation on mobile, reduced-
   motion, and no-WebGL.
4. **Typography and spacing are flawless** — kerning, rhythm, hierarchy, tabular score
   numerals; the words read like editorial, not marketing filler.
5. **The glow is disciplined** — it emits and never smears or bands; the film-grain finish
   reads expensive.
6. **Accessible and honest** — AA contrast, keyboard/SR support, and zero overstated medical
   claims.
7. A stranger who lands on it understands, within ten seconds, that **Contexta is verified
   medical translation you can trust** — and *wants* to keep scrolling.

Build to that bar. If a choice is between "more effects" and "more polish," choose polish.
```
carry → echo back → reconcile → verify
```
That rhythm is the whole site. Make it beautiful.
