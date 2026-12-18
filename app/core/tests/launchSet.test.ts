// The launch set rule of profile-extensions spec 2.5 (D4).

import { describe, expect, it } from "vitest";
import { launchSet } from "../src/launchSet.ts";

const A = "a".repeat(32);
const B = "b".repeat(32);
const C = "c".repeat(32);
const D = "d".repeat(32);

describe("launchSet", () => {
  it("is the group's extensions plus the profile's on rows minus its off rows, sorted by id", () => {
    const set = launchSet([C, A], [
      { extensionId: D, state: "on" },
      { extensionId: A, state: "off" },
      { extensionId: B, state: "on" },
    ]);
    expect(set).toEqual([B, C, D]);
  });

  it("uses only the profile's rows for a profile with no group", () => {
    expect(launchSet([], [{ extensionId: B, state: "on" }, { extensionId: A, state: "off" }])).toEqual([B]);
  });

  it("ignores a purge-only row, which follows the group", () => {
    expect(launchSet([A], [{ extensionId: A, state: null }, { extensionId: B, state: null }])).toEqual([A]);
  });

  it("is empty with no group row and no profile row", () => {
    expect(launchSet([], [])).toEqual([]);
  });
});
