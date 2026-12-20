// The arithmetic of a bar tab drag. Every tab of a strip has the same size along the strip, so a
// place is a slot of the tab size and the gap, counted from the start of the strip content.

import type { ProfileBarTab } from "@antidetect/contracts";

// A press that moves this far or less is a click.
export const DRAG_START_PX = 4;

export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

export interface DropPlace {
  index: number;
  // From the drop place to the lifted tab, in px along the strip.
  offset: number;
}

// `lead` is the leading edge of the lifted tab in px from the start of the strip content.
export function dropPlace(lead: number, slot: number, count: number): DropPlace {
  const held = clamp(lead, 0, Math.max(0, count - 1) * slot);
  const index = Math.round(held / slot);
  return { index, offset: held - index * slot };
}

export function moveId(ids: readonly string[], from: number, to: number): string[] {
  const next = ids.filter((_, index) => index !== from);
  next.splice(to, 0, ids[from]!);
  return next;
}

// The latest tabs in the order of `ids`. A tab that `ids` does not name goes at the end.
export function orderTabs(tabs: readonly ProfileBarTab[], ids: readonly string[]): ProfileBarTab[] {
  const byId = new Map(tabs.map((tab) => [tab.id, tab]));
  const placed = ids.flatMap((id) => {
    const tab = byId.get(id);
    return tab === undefined ? [] : [tab];
  });
  const named = new Set(ids);
  return [...placed, ...tabs.filter((tab) => !named.has(tab.id))];
}
