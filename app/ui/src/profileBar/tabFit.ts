// The tab width and the tabs in view for the room of the bar (one-window spec 2.4). A tab is
// 200 px, shrinks down to 120 px, and past that the bar shows arrows and the count of the
// tabs out of view.

import { PROFILE_TAB_MIN_WIDTH, PROFILE_TAB_WIDTH } from "@antidetect/contracts";

export const TAB_GAP = 4;
// The left arrow, the right arrow and the "+N" count together.
export const SCROLL_CONTROLS_WIDTH = 76;
// Below this width a tab drops the flag and the Agent mark.
export const TAB_WIDE_MIN = 150;

export interface TabFit {
  width: number;
  // How many tabs show at once. Equal to the tab count when the bar does not scroll.
  visible: number;
  scrolls: boolean;
}

export function fitTabs(count: number, room: number): TabFit {
  if (count === 0) return { width: PROFILE_TAB_WIDTH, visible: 0, scrolls: false };
  const each = Math.floor((room + TAB_GAP) / count) - TAB_GAP;
  if (each >= PROFILE_TAB_MIN_WIDTH) {
    return { width: Math.min(each, PROFILE_TAB_WIDTH), visible: count, scrolls: false };
  }
  const visible = Math.floor((room - SCROLL_CONTROLS_WIDTH + TAB_GAP) / (PROFILE_TAB_MIN_WIDTH + TAB_GAP));
  return { width: PROFILE_TAB_MIN_WIDTH, visible: Math.max(1, Math.min(visible, count)), scrolls: true };
}

// The first tab in view after a scroll, kept so that the active tab stays in view.
export function keepInView(first: number, active: number, visible: number, count: number): number {
  const last = Math.max(0, count - visible);
  let next = Math.min(Math.max(first, 0), last);
  if (active >= 0 && active < next) next = active;
  if (active >= 0 && active >= next + visible) next = active - visible + 1;
  return Math.min(Math.max(next, 0), last);
}
