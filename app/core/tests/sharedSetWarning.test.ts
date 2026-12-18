// The shared-set warning thresholds of profile-extensions spec 2.12 (R16).

import { describe, expect, it } from "vitest";
import { sharedSetWarnings, type SharedSetEntry, type SharedSetProfile } from "../src/sharedSetWarning.ts";

const WALLET = "a".repeat(32);
const BLOCKER = "b".repeat(32);
const RESOURCES = "c".repeat(32);
const QUIET = "d".repeat(32);

const entries = new Map<string, SharedSetEntry>([
  [WALLET, { contentScriptMatches: ["<all_urls>"], hasWebAccessibleResources: true }],
  [BLOCKER, { contentScriptMatches: ["https://*/*"], hasWebAccessibleResources: false }],
  [RESOURCES, { contentScriptMatches: ["https://example.com/*"], hasWebAccessibleResources: true }],
  [QUIET, { contentScriptMatches: [], hasWebAccessibleResources: false }],
]);

function profiles(count: number, launch: string[], hideExtensions = true): SharedSetProfile[] {
  return Array.from({ length: count }, (_, index) => ({
    profileId: `p${index}`,
    hideExtensions,
    launchSet: launch,
  }));
}

describe("sharedSetWarnings", () => {
  it("warns when 5 profiles share one visible set of 2 extensions", () => {
    const warnings = sharedSetWarnings(profiles(5, [BLOCKER, WALLET, QUIET]), entries);
    expect(warnings).toEqual([
      { extensionIds: [WALLET, BLOCKER], profileIds: ["p0", "p1", "p2", "p3", "p4"], count: 5 },
    ]);
  });

  it("does not warn for 4 profiles", () => {
    expect(sharedSetWarnings(profiles(4, [WALLET, BLOCKER]), entries)).toEqual([]);
  });

  it("does not warn for a visible set of 1 extension", () => {
    expect(sharedSetWarnings(profiles(8, [WALLET, QUIET, RESOURCES]), entries)).toEqual([]);
  });

  it("adds the web-accessible extensions to the set when Hide extensions is off", () => {
    const warnings = sharedSetWarnings(profiles(5, [WALLET, RESOURCES], false), entries);
    expect(warnings.map((warning) => warning.extensionIds)).toEqual([[WALLET, RESOURCES]]);
    expect(sharedSetWarnings(profiles(5, [WALLET, RESOURCES], true), entries)).toEqual([]);
  });

  it("counts only identical sets", () => {
    const mixed = [...profiles(3, [WALLET, BLOCKER]), ...profiles(2, [WALLET, BLOCKER, RESOURCES], false)];
    expect(sharedSetWarnings(mixed, entries)).toEqual([]);
  });
});
