// The geometry of the bar page (one-window-in-engine 2.2, 2.8). The bar fills its engine view:
// 40 px high at the bottom or the top, 200 px wide at the left or the right. A pop opens in an
// engine bubble anchored to the box of the element that asks for it.

import type { ProfileBarDock } from "@antidetect/contracts";

export function isVerticalDock(dock: ProfileBarDock): boolean {
  return dock === "left" || dock === "right";
}

// The box of a button or a tab in CSS px of the bar view, rounded to whole pixels.
export interface PopAnchor {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function anchorOf(element: Element): PopAnchor {
  const rect = element.getBoundingClientRect();
  return { x: Math.round(rect.left), y: Math.round(rect.top), w: Math.round(rect.width), h: Math.round(rect.height) };
}
