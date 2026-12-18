// Spec 2.3 and D10: one session per profile per day, inside the window of the
// profile's time zone, 5 minutes or more apart, budget within the factor.

import { describe, expect, it } from "vitest";
import { WARMUP_PLAN_DEFAULTS, type WarmupPlanSettings } from "@antidetect/contracts";
import { BUDGET_FACTOR, localToUtc, MIN_GAP_MS, planSessions } from "../../src/warmup/schedule.ts";

function settings(overrides: Partial<WarmupPlanSettings> = {}): WarmupPlanSettings {
  return { ...WARMUP_PLAN_DEFAULTS, themes: [...WARMUP_PLAN_DEFAULTS.themes], ...overrides };
}

function localMinute(timeZone: string, iso: string): { date: string; minute: number } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
      .formatToParts(new Date(iso))
      .map((part) => [part.type, part.value]),
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, minute: Number(parts.hour) * 60 + Number(parts.minute) };
}

// Two cases cross a DST change inside their 5 days: Berlin 2026-10-25, New York 2026-11-01.
const ZONES = [
  { timeZone: "Europe/Berlin", now: "2026-10-23T05:00:00.000Z" },
  { timeZone: "America/New_York", now: "2026-10-30T11:00:00.000Z" },
  { timeZone: "Asia/Tokyo", now: "2026-11-23T00:30:00.000Z" },
];

describe("planSessions", () => {
  for (const { timeZone, now } of ZONES) {
    it(`gives 5 sessions inside the ${timeZone} window, 5 minutes or more apart`, () => {
      const window = { start: "09:00", end: "12:00" };
      const rows = planSessions({ planId: "plan-a", profileId: "p1", timeZone, now: new Date(now), settings: settings({ startNow: false, window, minutesPerDay: 30 }) });
      expect(rows.map((row) => row.day)).toEqual([1, 2, 3, 4, 5]);
      const dates = new Set<string>();
      for (const row of rows) {
        const due = localMinute(timeZone, row.dueAt);
        const end = localMinute(timeZone, row.windowEndAt);
        dates.add(due.date);
        expect(due.minute).toBeGreaterThanOrEqual(9 * 60);
        expect(due.minute * 60_000 + row.budgetMs).toBeLessThanOrEqual(12 * 60 * 60_000 + 60_000);
        expect(end).toEqual({ date: due.date, minute: 12 * 60 });
        expect(row.budgetMs).toBeGreaterThanOrEqual(30 * 60_000 * BUDGET_FACTOR.min);
        expect(row.budgetMs).toBeLessThanOrEqual(30 * 60_000 * BUDGET_FACTOR.max);
        expect(row.dueAt.endsWith("Z")).toBe(true);
      }
      expect(dates.size).toBe(5);
      for (let index = 1; index < rows.length; index += 1) {
        expect(Date.parse(rows[index]!.dueAt) - Date.parse(rows[index - 1]!.dueAt)).toBeGreaterThanOrEqual(MIN_GAP_MS);
      }
    });
  }

  it("keeps the local wall time across a DST change and moves the UTC time", () => {
    const before = localToUtc("Europe/Berlin", { year: 2026, month: 10, day: 24 }, 9 * 60);
    const after = localToUtc("Europe/Berlin", { year: 2026, month: 10, day: 25 }, 9 * 60);
    expect(before.toISOString()).toBe("2026-10-24T07:00:00.000Z");
    expect(after.toISOString()).toBe("2026-10-25T08:00:00.000Z");
  });

  it("makes day 1 due at once with startNow and keeps room for its budget", () => {
    const now = new Date("2026-11-23T22:30:00.000Z");
    const rows = planSessions({ planId: "plan-b", profileId: "p1", timeZone: "Europe/Berlin", now, settings: settings() });
    expect(rows).toHaveLength(5);
    expect(rows[0]!.dueAt).toBe(now.toISOString());
    expect(Date.parse(rows[0]!.windowEndAt)).toBeGreaterThanOrEqual(now.getTime() + rows[0]!.budgetMs);
    expect(localMinute("Europe/Berlin", rows[1]!.dueAt).date).toBe("2026-11-24");
  });

  it("starts tomorrow when the plan waits for the window and today's window has passed", () => {
    const rows = planSessions({ planId: "plan-c", profileId: "p1", timeZone: "Europe/Berlin", now: new Date("2026-11-23T21:00:00.000Z"), settings: settings({ startNow: false }) });
    expect(localMinute("Europe/Berlin", rows[0]!.dueAt).date).toBe("2026-11-24");
  });

  it("starts after now on today's date when the window is still open", () => {
    const now = new Date("2026-11-23T12:00:00.000Z");
    const rows = planSessions({ planId: "plan-d", profileId: "p1", timeZone: "Europe/Berlin", now, settings: settings({ startNow: false }) });
    expect(localMinute("Europe/Berlin", rows[0]!.dueAt).date).toBe("2026-11-23");
    expect(Date.parse(rows[0]!.dueAt)).toBeGreaterThan(now.getTime());
  });

  it("gives the same times for the same seed and other times for another profile", () => {
    const input = { planId: "plan-e", timeZone: "UTC", now: new Date("2026-11-23T00:00:00.000Z"), settings: settings({ startNow: false }) };
    const first = planSessions({ ...input, profileId: "p1" });
    const again = planSessions({ ...input, profileId: "p1" });
    const other = planSessions({ ...input, profileId: "p2" });
    expect(again.map((row) => [row.dueAt, row.budgetMs])).toEqual(first.map((row) => [row.dueAt, row.budgetMs]));
    expect(other.map((row) => row.dueAt)).not.toEqual(first.map((row) => row.dueAt));
    expect(new Set([...first, ...again].map((row) => row.id)).size).toBe(10);
    expect(first[0]!.id).toMatch(/^warmup-session-[0-9a-f-]{36}$/);
  });

  it("keeps two sessions 5 minutes apart when a whole-day window puts them close", () => {
    const window = { start: "00:00", end: "23:59" };
    const rows = planSessions({ planId: "plan-f", profileId: "p1", timeZone: "UTC", now: new Date("2026-11-23T23:58:00.000Z"), settings: settings({ window, minutesPerDay: 5, days: 30 }) });
    for (let index = 1; index < rows.length; index += 1) {
      expect(Date.parse(rows[index]!.dueAt) - Date.parse(rows[index - 1]!.dueAt)).toBeGreaterThanOrEqual(MIN_GAP_MS);
    }
  });
});
