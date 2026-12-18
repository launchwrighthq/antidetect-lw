// The side of its anchor where a menu opens, and the height it may take there. A menu opens
// down when it fits below the anchor, and else on the side with more room.

export interface MenuPlacement {
  side: "down" | "up";
  maxHeight: number;
}

export interface VerticalBounds {
  top: number;
  bottom: number;
}

// The distance from the anchor to the menu (`.menu` of kit.css), in px.
const MENU_GAP = 4;
// The room kept between the menu and the edge of the bounds, in px.
const EDGE_MARGIN = 8;

export function placeMenu(anchor: VerticalBounds, menuHeight: number, bounds: VerticalBounds): MenuPlacement {
  const below = bounds.bottom - anchor.bottom - MENU_GAP - EDGE_MARGIN;
  const above = anchor.top - bounds.top - MENU_GAP - EDGE_MARGIN;
  if (menuHeight <= below || below >= above) return { side: "down", maxHeight: Math.max(below, 0) };
  return { side: "up", maxHeight: above };
}

// The visible part of the nearest scrolling ancestor, which clips an absolute menu.
export function scrollBounds(element: Element): VerticalBounds {
  const viewport = { top: 0, bottom: window.innerHeight };
  for (let node = element.parentElement; node !== null; node = node.parentElement) {
    const overflow = getComputedStyle(node).overflowY;
    if (overflow !== "auto" && overflow !== "scroll" && overflow !== "hidden") continue;
    const rect = node.getBoundingClientRect();
    return { top: Math.max(rect.top, viewport.top), bottom: Math.min(rect.bottom, viewport.bottom) };
  }
  return viewport;
}
