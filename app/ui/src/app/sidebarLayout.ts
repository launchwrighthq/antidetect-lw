// The width and the collapsed state of the sidebar (sidebar-layout spec 2.3, 2.4), kept in
// localStorage beside the home view. A missing or damaged value reads as the default layout.

import { useEffect, useState } from "react";

export const SIDEBAR_KEY = "antidetect.sidebar";

// All in px.
export const RAIL_WIDTH = 56;
export const MIN_WIDTH = 200;
export const MAX_WIDTH = 420;
export const DEFAULT_WIDTH = 232;
// A drag to a width below this collapses the sidebar, about halfway from the rail to MIN_WIDTH.
export const COLLAPSE_BELOW = 130;
export const KEY_STEP = 16;

export interface SidebarLayout {
  // The expanded width. It stays while the sidebar is collapsed.
  width: number;
  collapsed: boolean;
}

export const DEFAULT_LAYOUT: SidebarLayout = { width: DEFAULT_WIDTH, collapsed: false };

const viewerStorage = () => window.localStorage;

function clampWidth(width: number): number {
  return Math.round(Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, width)));
}

export function dragTo(start: SidebarLayout, width: number): SidebarLayout {
  if (width < COLLAPSE_BELOW) return { ...start, collapsed: true };
  return { width: clampWidth(width), collapsed: false };
}

// The keys of the ARIA window splitter. Null for a key that the handle does not use.
export function pressKey(layout: SidebarLayout, key: string): SidebarLayout | null {
  switch (key) {
    case "Enter":
      return { ...layout, collapsed: !layout.collapsed };
    case "Home":
      return { width: MIN_WIDTH, collapsed: false };
    case "End":
      return { width: MAX_WIDTH, collapsed: false };
    case "ArrowLeft":
      if (layout.collapsed) return layout;
      if (layout.width === MIN_WIDTH) return { ...layout, collapsed: true };
      return { ...layout, width: clampWidth(layout.width - KEY_STEP) };
    case "ArrowRight":
      if (layout.collapsed) return { ...layout, collapsed: false };
      return { ...layout, width: clampWidth(layout.width + KEY_STEP) };
    default:
      return null;
  }
}

// Storage can be absent or throw, as for the home view (homeView.ts): the layout is a per-viewer
// convenience, so the default shows then.
export function loadSidebarLayout(storage: () => Storage = viewerStorage): SidebarLayout {
  try {
    const saved: unknown = JSON.parse(storage().getItem(SIDEBAR_KEY) ?? "null");
    if (typeof saved !== "object" || saved === null) return DEFAULT_LAYOUT;
    const { width, collapsed } = saved as Partial<Record<keyof SidebarLayout, unknown>>;
    return {
      width: typeof width === "number" && Number.isFinite(width) ? clampWidth(width) : DEFAULT_WIDTH,
      collapsed: collapsed === true,
    };
  } catch {
    return DEFAULT_LAYOUT;
  }
}

export function saveSidebarLayout(layout: SidebarLayout, storage: () => Storage = viewerStorage): boolean {
  try {
    storage().setItem(SIDEBAR_KEY, JSON.stringify(layout));
    return true;
  } catch {
    return false;
  }
}

export function useSidebarLayout(): [SidebarLayout, (layout: SidebarLayout) => void] {
  const [layout, setLayout] = useState<SidebarLayout>(() => loadSidebarLayout());
  useEffect(() => {
    saveSidebarLayout(layout);
  }, [layout]);
  return [layout, setLayout];
}
