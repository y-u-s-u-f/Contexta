import type { Config } from "tailwindcss";

/**
 * Design tokens for Contexta Health.
 *
 * COLOR ENCODES LANGUAGE (CLAUDE.md, non-negotiable):
 *   - english / blue  = the doctor (English)
 *   - french  / pink  = the patient (French)
 * ONE accent (deeper blue) is reserved for PRIMARY ACTIONS ONLY (mic, confirm).
 * Semantic green/amber are for real status ONLY (accuracy pass / confirm gate).
 *
 * Colors are driven by CSS variables (see globals.css) so dark mode can swap the
 * pastel tints to low-opacity overlays without changing component classes.
 */
const config: Config = {
  darkMode: "class",
  content: [
    "./app/**/*.{ts,tsx}",
    "./components/**/*.{ts,tsx}",
    "./lib/**/*.{ts,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        // Language-encoding tints (patient/doctor panels — solid, for reading).
        english: {
          panel: "var(--english-panel)",
          text: "var(--english-text)",
          border: "var(--english-border)",
        },
        french: {
          panel: "var(--french-panel)",
          text: "var(--french-text)",
          border: "var(--french-border)",
        },
        // The single accent — primary actions only (mic, confirm).
        accent: {
          DEFAULT: "var(--accent)",
          hover: "var(--accent-hover)",
          text: "var(--accent-text)",
        },
        // Semantic status — real status only, never decoration.
        pass: "var(--pass)", // green: score >= 90
        confirm: "var(--confirm)", // amber: score < 90, confirm-before-continuing
        // Neutral base.
        surface: "var(--surface)",
        "surface-muted": "var(--surface-muted)",
        ink: "var(--ink)",
        "ink-muted": "var(--ink-muted)",
      },
      backdropBlur: {
        glass: "12px",
      },
      boxShadow: {
        // Lift for the high-stakes card so its solid material reads as "above".
        stakes: "0 10px 40px -8px rgba(0,0,0,0.35)",
      },
    },
  },
  plugins: [],
};

export default config;
