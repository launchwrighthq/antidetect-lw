// The tabs that a launch starts with, as --restore-last-session gives them.
// The fake engine saves no session, so a test seeds them with a JSON file:
//   [{ "url": "https://example.com/", "proxyRule": "<rule id>" }]
// An empty list gives the blank tab of a launch with no session.

import { readFileSync } from "node:fs";
import { FAKE_ENGINE_SWITCH_PREFIX } from "./loadedExtensions.ts";

export const RESTORE_TABS_SWITCH = `${FAKE_ENGINE_SWITCH_PREFIX}restore-tabs`;

export interface RestoredTab {
  url: string;
  proxyRule?: string;
}

function isRestoredTab(value: unknown): value is RestoredTab {
  if (typeof value !== "object" || value === null) return false;
  const { url, proxyRule } = value as { url?: unknown; proxyRule?: unknown };
  return typeof url === "string" && (proxyRule === undefined || (typeof proxyRule === "string" && proxyRule !== ""));
}

export function readRestoredTabs(path: string): RestoredTab[] {
  const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
  if (!Array.isArray(parsed) || !parsed.every(isRestoredTab)) {
    throw new Error(`${path} is not a list of restored tabs with a url and an optional proxyRule`);
  }
  return parsed;
}
