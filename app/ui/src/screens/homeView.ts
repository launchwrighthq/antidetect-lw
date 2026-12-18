// The grid or table choice of the home, kept in localStorage beside the home query (home-layout
// spec 2.3, V2). A missing or unknown value reads as the grid.

import { useCallback, useState } from "react";
import type { HomeView } from "../ui/ViewSwitch.tsx";

export const HOME_VIEW_KEY = "antidetect.home.view";

const viewerStorage = () => window.localStorage;

// Storage can be absent or throw, as for the home query (profileFilter.ts): the view is a
// per-viewer convenience, so the grid shows then.
export function loadHomeView(storage: () => Storage = viewerStorage): HomeView {
  try {
    return storage().getItem(HOME_VIEW_KEY) === "table" ? "table" : "grid";
  } catch {
    return "grid";
  }
}

export function saveHomeView(view: HomeView, storage: () => Storage = viewerStorage): boolean {
  try {
    storage().setItem(HOME_VIEW_KEY, view);
    return true;
  } catch {
    return false;
  }
}

export function useHomeView(): [HomeView, (view: HomeView) => void] {
  const [view, setView] = useState<HomeView>(() => loadHomeView());
  const choose = useCallback((next: HomeView) => {
    setView(next);
    saveHomeView(next);
  }, []);
  return [view, choose];
}
