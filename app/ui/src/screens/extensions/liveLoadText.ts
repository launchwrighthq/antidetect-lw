// The texts of a live load answer (marketplace spec 2.6, 2.7, 3.5).

import type { LiveLoadEntry, LiveLoadStatus } from "../../api/types.ts";

export const ENGINE_RESTART_TEXT = "This engine version loads new extensions at the next launch.";
export const RELOAD_TABS_TEXT = "Reload open tabs to use it there.";

export function liveLoadWith(liveLoad: LiveLoadEntry[] | undefined, status: LiveLoadStatus): LiveLoadEntry[] {
  return (liveLoad ?? []).filter((entry) => entry.status === status);
}

// "Loaded in 3 running profiles. Reload open tabs to use it there.", or "" when no profile loaded it.
export function loadedText(liveLoad: LiveLoadEntry[] | undefined): string {
  const count = new Set(liveLoadWith(liveLoad, "loaded").map((entry) => entry.profileId)).size;
  if (count === 0) return "";
  return `Loaded in ${count} running ${count === 1 ? "profile" : "profiles"}. ${RELOAD_TABS_TEXT}`;
}

// "Removed from 2 running profiles.", or "" when no running profile unloaded it (D15).
export function unloadedText(liveLoad: LiveLoadEntry[] | undefined): string {
  const count = new Set(liveLoadWith(liveLoad, "unloaded").map((entry) => entry.profileId)).size;
  if (count === 0) return "";
  return `Removed from ${count} running ${count === 1 ? "profile" : "profiles"}.`;
}

export function installedText(name: string, liveLoad: LiveLoadEntry[] | undefined): string {
  return [`${name} installed.`, loadedText(liveLoad)].filter((part) => part.length > 0).join(" ");
}

// The core gives the reason of a needs_restart entry. An entry with none comes from an engine
// build that has no loadExtensions method.
export function restartReason(entry: LiveLoadEntry): string {
  return entry.message ?? ENGINE_RESTART_TEXT;
}

export function failedText(entry: LiveLoadEntry, extensionName: string): string {
  const reason = entry.message ?? "The engine gave no reason.";
  if (entry.status === "unload_failed") {
    return `${entry.profileName} still runs ${extensionName}. The next launch leaves it out. Reason: ${reason}`;
  }
  return `${entry.profileName} did not load ${extensionName}. It loads at the next launch. Reason: ${reason}`;
}

// The failed loads and the failed unloads (D15), which failedText tells apart.
export function liveLoadFailures(liveLoad: LiveLoadEntry[] | undefined): LiveLoadEntry[] {
  return [...liveLoadWith(liveLoad, "failed"), ...liveLoadWith(liveLoad, "unload_failed")];
}

export const SETTINGS_RESTART_TEXT = "This engine version applies extension settings at the next launch.";

// The live apply of a settings write (extension-settings spec 2.7, 2.9): how many running
// profiles got the values, and why each other one did not.
export function settingsAppliedText(liveApply: LiveLoadEntry[] | undefined): string {
  if ((liveApply ?? []).length === 0) return "Each profile gets them at its next launch.";
  const parts: string[] = [];
  const applied = new Set(liveLoadWith(liveApply, "applied").map((entry) => entry.profileId)).size;
  if (applied > 0) parts.push(`Applied in ${applied} running ${applied === 1 ? "profile" : "profiles"}.`);
  for (const entry of liveLoadWith(liveApply, "needs_restart")) {
    parts.push(`${entry.profileName}: ${entry.message ?? SETTINGS_RESTART_TEXT}`);
  }
  for (const entry of liveLoadFailures(liveApply)) {
    parts.push(
      `${entry.profileName} did not get them. It gets them at the next launch. Reason: ${entry.message ?? "The engine gave no reason."}`,
    );
  }
  return parts.join(" ");
}
