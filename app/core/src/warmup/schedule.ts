// The session rows of one profile in a new plan (spec 2.3, D10). Day d falls on
// the d-th local date of the profile's time zone from the plan start. Its due
// time is a random minute from window.start to window.end minus the budget,
// converted from local wall time to UTC through Intl, so a DST change moves
// the UTC time and keeps the local one.

import { parseWarmupTime, type WarmupPlanSettings } from "@antidetect/contracts";
import { createSeededRandom, warmupSeed } from "./seededRandom.ts";
import { newWarmupSessionId, type NewSessionRow } from "./sessionStore.ts";

export const MIN_GAP_MS = 300_000;
export const BUDGET_FACTOR = { min: 0.85, max: 1.15 } as const;
const MINUTE_MS = 60_000;

export interface PlanSessionsInput {
  planId: string;
  profileId: string;
  // IANA zone, the one a launch of the profile uses.
  timeZone: string;
  settings: WarmupPlanSettings;
  now: Date;
}

interface LocalDate {
  year: number;
  month: number;
  day: number;
}

function zoneParts(timeZone: string, at: Date): Record<string, number> {
  const format = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const parts: Record<string, number> = {};
  for (const part of format.formatToParts(at)) if (part.type !== "literal") parts[part.type] = Number(part.value);
  return parts;
}

// Milliseconds the zone is ahead of UTC at the instant at.
function zoneOffsetMs(timeZone: string, at: Date): number {
  const p = zoneParts(timeZone, at);
  const asUtc = Date.UTC(p.year ?? 0, (p.month ?? 1) - 1, p.day ?? 1, p.hour ?? 0, p.minute ?? 0, p.second ?? 0);
  return asUtc - Math.floor(at.getTime() / 1000) * 1000;
}

// A wall time inside a spring-forward gap lands one offset step later.
export function localToUtc(timeZone: string, date: LocalDate, minuteOfDay: number): Date {
  const wall = Date.UTC(date.year, date.month - 1, date.day, 0, minuteOfDay);
  const first = wall - zoneOffsetMs(timeZone, new Date(wall));
  const second = wall - zoneOffsetMs(timeZone, new Date(first));
  return new Date(second);
}

function localDate(timeZone: string, at: Date): LocalDate {
  const p = zoneParts(timeZone, at);
  return { year: p.year ?? 0, month: p.month ?? 1, day: p.day ?? 1 };
}

function addDays(date: LocalDate, days: number): LocalDate {
  const shifted = new Date(Date.UTC(date.year, date.month - 1, date.day + days));
  return { year: shifted.getUTCFullYear(), month: shifted.getUTCMonth() + 1, day: shifted.getUTCDate() };
}

function windowMinutes(settings: WarmupPlanSettings): { start: number; end: number } {
  const start = parseWarmupTime(settings.window.start);
  const end = parseWarmupTime(settings.window.end);
  if (start === undefined || end === undefined || end <= start) {
    throw new RangeError(`the warm-up window ${settings.window.start} to ${settings.window.end} is not a valid HH:MM range`);
  }
  return { start, end };
}

// The first local date of day 1: today, unless the plan waits for the window
// and today's latest start has passed.
function firstDate(input: PlanSessionsInput, window: { start: number; end: number }, budgetMinutes: number): LocalDate {
  const today = localDate(input.timeZone, input.now);
  if (input.settings.startNow) return today;
  const latest = localToUtc(input.timeZone, today, Math.max(window.start, window.end - budgetMinutes));
  return latest.getTime() > input.now.getTime() ? today : addDays(today, 1);
}

// The first whole local minute after now when date is today, else 0.
function minuteAfterNow(input: PlanSessionsInput, date: LocalDate): number {
  const p = zoneParts(input.timeZone, input.now);
  if (p.year !== date.year || p.month !== date.month || p.day !== date.day) return 0;
  return (p.hour ?? 0) * 60 + (p.minute ?? 0) + 1;
}

function dayRow(input: PlanSessionsInput, date: LocalDate, day: number, window: { start: number; end: number }, previousDue: number | null): NewSessionRow {
  const random = createSeededRandom(`schedule:${warmupSeed(input.planId, input.profileId, day)}`);
  const budgetMs = Math.round(input.settings.minutesPerDay * MINUTE_MS * random.float(BUDGET_FACTOR.min, BUDGET_FACTOR.max));
  const windowEnd = localToUtc(input.timeZone, date, window.end).getTime();
  const row = { id: newWarmupSessionId(), planId: input.planId, profileId: input.profileId, day, budgetMs };
  if (day === 1 && input.settings.startNow) {
    // A start-now session outside the window keeps room for its budget.
    const nowMs = input.now.getTime();
    return { ...row, dueAt: input.now.toISOString(), windowEndAt: new Date(Math.max(windowEnd, nowMs + budgetMs + MIN_GAP_MS)).toISOString() };
  }
  const latest = Math.max(window.start, window.end - Math.ceil(budgetMs / MINUTE_MS));
  const earliest = Math.min(latest, Math.max(window.start, minuteAfterNow(input, date)));
  let dueMs = localToUtc(input.timeZone, date, random.int(earliest, latest)).getTime();
  if (previousDue !== null && dueMs - previousDue < MIN_GAP_MS) dueMs = previousDue + MIN_GAP_MS;
  return { ...row, dueAt: new Date(dueMs).toISOString(), windowEndAt: new Date(windowEnd).toISOString() };
}

export function planSessions(input: PlanSessionsInput): NewSessionRow[] {
  const window = windowMinutes(input.settings);
  const maxBudgetMinutes = Math.ceil(input.settings.minutesPerDay * BUDGET_FACTOR.max);
  const start = firstDate(input, window, maxBudgetMinutes);
  const rows: NewSessionRow[] = [];
  for (let day = 1; day <= input.settings.days; day += 1) {
    const previous = rows.at(-1);
    rows.push(dayRow(input, addDays(start, day - 1), day, window, previous ? Date.parse(previous.dueAt) : null));
  }
  return rows;
}
