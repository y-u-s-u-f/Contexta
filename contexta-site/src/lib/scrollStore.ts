// A frame-mutable store the WebGL loop reads without triggering React renders.
// DOM/GSAP writes to it; R3F's useFrame reads from it.

export type Beat =
  | "hero"
  | "problem"
  | "how"
  | "human"
  | "showcase"
  | "numbers"
  | "close";

export const scroll = {
  progress: 0, // 0..1 through the whole page
  velocity: 0, // signed scroll velocity (normalized)
  hero: 0, // 0..1 progress within hero
  how: 0, // 0..1 progress within the "how it works" section
  reconcile: 0, // 0..1 verify moment (driven in the how section)
  beat: "hero" as Beat,
  // pointer, in NDC-ish space (-1..1), smoothed
  px: 0,
  py: 0,
  ptx: 0, // target
  pty: 0,
  // theme cross-fade: 0 = dark hero, 1 = light editorial
  light: 0,
  reduced: false,
};

export function setPointerTarget(x: number, y: number) {
  scroll.ptx = x;
  scroll.pty = y;
}
