"use client";

import { useCallback, useState } from "react";

/**
 * Expand/collapse for the two-panel live screen (build-order item 3).
 *
 * The two panels share one vertical axis, so their sizes are coupled: expanding
 * one collapses the other. There are three layouts:
 *   - "even"    — default split (both flex:1).
 *   - "patient" — patient expanded (~EXPANDED_PX), doctor collapsed (~COLLAPSED_PX).
 *   - "doctor"  — doctor expanded, patient collapsed.
 *
 * Tapping a panel's expand control toggles: collapse->expand->back to even.
 * (Tapping the panel that is already expanded snaps back to the even split.)
 */

/** Expanded panel height (~300px per spec). */
export const EXPANDED_PX = 300;
/** Collapsed panel height (~50px per spec). */
export const COLLAPSED_PX = 50;

type Layout = "even" | "patient" | "doctor";
type Panel = "patient" | "doctor";

/** A panel's resolved sizing for the current layout. */
export interface PanelSizing {
  /** True when this panel is the expanded one. */
  expanded: boolean;
  /**
   * Inline style to apply to the panel. In the even split it grows to fill;
   * when the layout favors one panel the two get fixed heights and stop growing.
   */
  style: { flex: string; height?: number };
}

export interface UseExpandCollapse {
  patient: PanelSizing;
  doctor: PanelSizing;
  /** Toggle handler for a panel's expand control. */
  toggle: (panel: Panel) => void;
}

function sizingFor(panel: Panel, layout: Layout): PanelSizing {
  if (layout === "even") {
    return { expanded: false, style: { flex: "1 1 0%" } };
  }
  const isExpanded = layout === panel;
  return {
    expanded: isExpanded,
    style: {
      flex: "0 0 auto",
      height: isExpanded ? EXPANDED_PX : COLLAPSED_PX,
    },
  };
}

export function useExpandCollapse(): UseExpandCollapse {
  const [layout, setLayout] = useState<Layout>("even");

  const toggle = useCallback((panel: Panel) => {
    // Tapping the already-expanded panel returns to the even split; otherwise
    // this panel becomes the expanded one.
    setLayout((current) => (current === panel ? "even" : panel));
  }, []);

  return {
    patient: sizingFor("patient", layout),
    doctor: sizingFor("doctor", layout),
    toggle,
  };
}
