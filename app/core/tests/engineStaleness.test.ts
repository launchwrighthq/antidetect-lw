// The behind-stable rule (engine-version-updates spec D16): more than 14 days
// after the stable date of the next major, by the clock alone.

import { describe, expect, it } from "vitest";
import { behindStableSince, isBehindStable } from "../src/engineStaleness.ts";

const NEXT_STABLE = "2026-12-08";

function daysAfter(days: number, time = "12:00:00"): Date {
  const base = new Date(`${NEXT_STABLE}T${time}Z`);
  return new Date(base.getTime() + days * 24 * 60 * 60 * 1000);
}

describe("isBehindStable", () => {
  it("is behind 15 days after the next stable date, and not at 13 or 14 days", () => {
    expect(isBehindStable(NEXT_STABLE, daysAfter(15))).toBe(true);
    expect(isBehindStable(NEXT_STABLE, daysAfter(14, "23:59:59"))).toBe(false);
    expect(isBehindStable(NEXT_STABLE, daysAfter(13))).toBe(false);
    expect(isBehindStable(NEXT_STABLE, daysAfter(15, "00:00:00"))).toBe(true);
  });

  it("is never behind before the next stable date or without one", () => {
    expect(isBehindStable(NEXT_STABLE, new Date("2026-11-23T00:00:00Z"))).toBe(false);
    expect(isBehindStable(null, daysAfter(400))).toBe(false);
  });

  it("refuses a date that is not YYYY-MM-DD", () => {
    expect(() => isBehindStable("next week", daysAfter(15))).toThrow(/nextStableDate "next week"/);
  });

  it("names the first day the engine counts as behind", () => {
    expect(behindStableSince(NEXT_STABLE)).toBe("2026-12-23");
  });
});
