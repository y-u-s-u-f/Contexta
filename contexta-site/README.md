# Contexta — Landing Page

An Awwwards-tier, scroll-driven WebGL landing page for **Contexta**, the live medical
interpreter that proves every translation kept its clinical meaning.

Built from `../landing-page-brief/Contexta-Website-Prompt.md`, with creative + technical
direction from a Fable 5 advisor and the "Verified Signal" concept.

![Hero](preview/01-hero-signal-pulse.png)

## Run it

```bash
npm install        # if quarantined on macOS: xattr -dr com.apple.quarantine node_modules
npm run dev        # http://localhost:5173
npm run build      # tsc + vite build
```

## The signature idea — "The Verified Signal"

A living ECG/waveform ribbon carries a word across a language divide and proves it arrived
intact, on the rhythm **carry → echo back → reconcile → verify**. The whole hero is driven by
one uniform, `uPhase ∈ [0,4]`. At rest the line beats a calm ~60bpm QRS; on the pulse a
sharp incandescent P-QRS-T complex rises, an echo returns, and the line blooms teal→emerald.

The page then **dawns** from a cinematic dark hero into light editorial sections — the
verification *is* the light arriving.

## Architecture

```
src/
  App.tsx                 mounts loader, canvas (or fallback), ECG margin, nav + sections
  lib/
    scrollStore.ts        frame-mutable store the WebGL loop reads (no React renders/frame)
    useSmoothScroll.ts    Lenis <-> GSAP ticker + ScrollTrigger, global reveal, pointer
    webgl.ts              WebGL capability probe
  webgl/
    CanvasRoot.tsx        <Canvas> — DPR cap 1.75, pauses when tab hidden
    Scene.tsx             composition + dawn clear-color lerp
    Waveform.tsx          three ribbons; the uPhase intro/ambient clock; cursor damping
    GlyphMotes.tsx        ~520 GPU point motes (cubic size falloff — depth, not soup)
    Effects.tsx           HDR-selective Bloom (threshold 1.0) + Noise grain + Vignette
    shaders.ts            GLSL: simplex noise, ECG QRS kernel, ribbon vert/frag
  components/             Nav (theme-aware), MagneticButton, ScoreCounter (hold-at-99),
                          AnchorPill, EcgProgress (scroll margin), Loader
  sections/               Hero, Problem, HowItWorks, HumanNet, Showcase, Numbers, Close
  styles/                 tokens.css (every hex/ease), global.css, sections.css
  fallback/StaticHero.tsx no-WebGL path
```

### Sync doctrine
One clock. Lenis drives GSAP's ticker; scroll writes to `scrollStore`; R3F's `useFrame`
reads it and updates uniforms. **React never re-renders during scroll.**

## Implemented from the brief

- Custom-shader "Verified Signal" hero (ribbons + ECG QRS + carry/echo/reconcile/verify)
- HDR-selective bloom, film grain, dither (no banding), vignette
- Dark→light "dawn" scroll transition
- Full scroll storyboard across seven sections
- Signature "hold at 99 → commit to 100" verify counter
- ECG progress margin, crafted loader, magnetic buttons, theme-aware nav
- Real product screenshots composited into the showcase + safety sections
- `prefers-reduced-motion` path + no-WebGL static fallback
- Honest guardrail line: *"Contexta translates. It never diagnoses."*

## Notes / where to take it further

- Copy, contact details (`contexta.health`), and any statistics should be confirmed with the
  founders before publishing — Contexta is early-stage; avoid implying regulatory clearance.
- Fable's advisor brief lists further high-leverage touches not yet built (MSDF real-word
  motes resolving into an anchor pill; the "scroll as consent" amber-gate interaction;
  per-section pulse handoffs).
- Mobile is responsive; for production, further reduce particle count and drop DoF on small
  screens.

`preview/` holds rendered screenshots of every section.
