// data/refresh-rates.json: the refresh rate that a page of each device reads (agent-display
// spec 2.5, R14). The device files are locked, so the values live beside them and render joins
// them into screen.refreshRate. The Python refresh_rates.py runs the same checks.

import { existsSync } from "node:fs";
import { join } from "node:path";
import { REFRESH_RATE_MAX_HZ, REFRESH_RATE_MIN_HZ } from "@antidetect/contracts";
import { DEFAULT_DATA_DIR, readJsonFile } from "./dataDir.ts";
import { REFRESH_RATE_BASES, type RefreshRateEntry } from "./types.ts";

export const REFRESH_RATE_FILE = "refresh-rates.json";

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function entryErrors(id: string, entry: unknown): string[] {
  if (!isObject(entry)) return [`entry ${id} must be an object`];
  const errors: string[] = [];
  const rate = entry.refreshRate;
  if (typeof rate !== "number" || rate < REFRESH_RATE_MIN_HZ || rate > REFRESH_RATE_MAX_HZ) {
    errors.push(`invalid field ${id}.refreshRate, expected a number from ${REFRESH_RATE_MIN_HZ} to ${REFRESH_RATE_MAX_HZ}`);
  }
  if (!REFRESH_RATE_BASES.includes(entry.basis as never)) errors.push(`invalid field ${id}.basis, expected ${REFRESH_RATE_BASES.join(", ")}`);
  if (typeof entry.source !== "string" || entry.source === "") errors.push(`invalid field ${id}.source`);
  if ("note" in entry && typeof entry.note !== "string") errors.push(`invalid field ${id}.note`);
  return errors;
}

export function checkRefreshRates(value: unknown): Map<string, RefreshRateEntry> {
  if (!isObject(value)) throw new Error(`refresh rate file ${REFRESH_RATE_FILE} must hold a JSON object`);
  const errors = Object.entries(value).flatMap(([id, entry]) => entryErrors(id, entry));
  if (errors.length > 0) throw new Error(`refresh rate file ${REFRESH_RATE_FILE} is invalid: ${errors.join("; ")}`);
  return new Map(Object.entries(value as Record<string, RefreshRateEntry>));
}

// null for a data folder without the file: its devices render without screen.refreshRate.
export function loadRefreshRates(dataDir: string = DEFAULT_DATA_DIR): Map<string, RefreshRateEntry> | null {
  if (!existsSync(join(dataDir, REFRESH_RATE_FILE))) return null;
  return checkRefreshRates(readJsonFile(dataDir, REFRESH_RATE_FILE, "refresh rate"));
}

// Every device needs an entry, and every entry needs a device.
export function checkRefreshRateIds(deviceIds: readonly string[], refreshRates: ReadonlyMap<string, RefreshRateEntry> | null): void {
  if (!refreshRates) return;
  const known = new Set(deviceIds);
  const problems = [
    ...deviceIds.filter((id) => !refreshRates.has(id)).map((id) => `device ${id} has no entry`),
    ...[...refreshRates.keys()].filter((id) => !known.has(id)).map((id) => `entry ${id} names no device`),
  ];
  if (problems.length > 0) throw new Error(`refresh rate file ${REFRESH_RATE_FILE} is invalid: ${problems.join("; ")}`);
}

export function refreshRateOf(deviceId: string, refreshRates: ReadonlyMap<string, RefreshRateEntry> | null): number | undefined {
  if (!refreshRates) return undefined;
  const entry = refreshRates.get(deviceId);
  if (!entry) throw new Error(`refresh rate file ${REFRESH_RATE_FILE} is invalid: device ${deviceId} has no entry`);
  return entry.refreshRate;
}
