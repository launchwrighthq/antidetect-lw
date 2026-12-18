// The requests of the bar page and the pop page to their engine (one-window-in-engine 2.8). A
// page calls window.open with a path on its own origin. The engine opens no window and acts.

import { ENGINE_POP_PATH, type ProfileBarPopKind } from "@antidetect/contracts";
import type { PopAnchor } from "./barGeometry.ts";

export type OpenEnginePath = (path: string) => void;

export const openEnginePath: OpenEnginePath = (path) => {
  window.open(path);
};

// tab names the profile of a hover card.
export function popPath(kind: ProfileBarPopKind, host: string, anchor: PopAnchor, tab?: string): string {
  const query = new URLSearchParams({ kind, host, x: String(anchor.x), y: String(anchor.y), w: String(anchor.w), h: String(anchor.h) });
  if (tab !== undefined) query.set("tab", tab);
  return `${ENGINE_POP_PATH}?${query.toString()}`;
}
