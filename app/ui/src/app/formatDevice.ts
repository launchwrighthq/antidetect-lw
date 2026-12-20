// Display helpers for a device label and a profile row (spec section 2.6). A row
// reads "Shopper-US-01 Win11 Chrome 141 US", so these turn a device label and an
// exit country into that one line. Pure functions, so the row test reads the
// exact string.

import type { DeviceLabel, ProfileEngine, ProxyState } from "../api/types.ts";

// The Chrome part of a tile subtitle (engine-version-updates R1): the major of the next
// launch, and "pinned" when the profile pins it.
export function chromeLabel(chromeVersion: string, engine: Pick<ProfileEngine, "mode">): string {
  return engine.mode === "pinned" ? `Chrome ${chromeVersion}, pinned` : `Chrome ${chromeVersion}`;
}

export function deviceLine(device: DeviceLabel, exitCountry: string | null): string {
  const parts = [device.osShort, `Chrome ${device.chromeVersion}`];
  if (exitCountry) parts.push(exitCountry);
  return parts.join("  ");
}

const proxyStateLabels: Record<ProxyState, string> = {
  ok: "proxy ok",
  warn: "proxy warn",
  fail: "proxy fail",
  unchecked: "proxy unchecked",
  none: "no proxy",
  recovering: "proxy recovering",
};

export function proxyStateLabel(state: ProxyState): string {
  return proxyStateLabels[state];
}

export function trustScoreLabel(score: number | null): string {
  return score === null ? "trust n/a" : `trust ${score}`;
}

// A trust score maps to a band so the row color reads at a glance. The bands
// follow the self-test score range of 0 to 100.
export type ScoreBand = "high" | "medium" | "low" | "none";

export function scoreBand(score: number | null): ScoreBand {
  if (score === null) return "none";
  if (score >= 90) return "high";
  if (score >= 70) return "medium";
  return "low";
}
