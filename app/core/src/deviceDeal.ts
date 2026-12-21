// The device rule of a CSV row and of "Create several" (bulk-actions spec 2.10,
// D10): empty or "Random", a filter such as `os=Windows chrome=141`, or a device
// id. A batch keeps one shuffled pool per distinct rule and deals from it with no
// repeat until the pool is used up. Devices with no host shortfall come first; a
// shortfall device is dealt only when no fitting device matches.

import { randomInt } from "node:crypto";
import type { NewProfileDevice } from "@antidetect/contracts";
import type { CoreContext } from "./coreApi.ts";
import { inNewProfilePool, noDeviceForSettingMessage } from "./deviceCatalog.ts";
import type { DeviceDb, DeviceRow } from "./deviceDb.ts";
import { NO_SHORTFALLS } from "./deviceFit.ts";
import { deviceSummary } from "./deviceReadModel.ts";
import type { DeviceFitter } from "./hostCompatibility.ts";

export interface DeviceFilter {
  os?: string;
  deviceClass?: string;
  chrome?: string;
  freshness?: "fresh" | "all";
}

export type DeviceRule = { kind: "random" } | { kind: "filter"; filter: DeviceFilter } | { kind: "id"; id: string };

export type RuleParse = { ok: true; rule: DeviceRule } | { ok: false; message: string };

const FILTER_KEYS: Record<string, keyof DeviceFilter> = { os: "os", class: "deviceClass", chrome: "chrome", freshness: "freshness" };

export function parseDeviceRule(text: string): RuleParse {
  const value = text.trim();
  if (value === "" || value.toLowerCase() === "random") return { ok: true, rule: { kind: "random" } };
  if (!value.includes("=")) return { ok: true, rule: { kind: "id", id: value } };
  if (!/^[^\s=]+=/.test(value)) return { ok: false, message: `the device filter "${value}" is not a list of key=value pairs` };
  const filter: DeviceFilter = {};
  // A value may hold spaces, such as `os=Windows 11 chrome=141`.
  for (const [, rawKey, rawValue] of value.matchAll(/([^\s=]+)=(.*?)(?=\s+[^\s=]+=|$)/g)) {
    const key = FILTER_KEYS[rawKey!.toLowerCase()];
    const setting = rawValue!.trim();
    if (!key) return { ok: false, message: `unknown device filter key "${rawKey}"; use os, class, chrome or freshness` };
    if (setting === "") return { ok: false, message: `the device filter key "${rawKey}" has no value` };
    if (key === "freshness" && setting !== "fresh" && setting !== "all") {
      return { ok: false, message: `freshness is "${setting}"; use fresh or all` };
    }
    if (key === "chrome" && !/^\d+$/.test(setting)) return { ok: false, message: `chrome is "${setting}"; use a major version such as 141` };
    filter[key] = setting as never;
  }
  return { ok: true, rule: { kind: "filter", filter } };
}

export function ruleText(rule: DeviceRule): string {
  if (rule.kind === "random") return "Random";
  if (rule.kind === "id") return rule.id;
  const names: Record<keyof DeviceFilter, string> = { os: "os", deviceClass: "class", chrome: "chrome", freshness: "freshness" };
  return (Object.keys(rule.filter) as Array<keyof DeviceFilter>).map((key) => `${names[key]}=${rule.filter[key]}`).join(" ");
}

export interface DeviceDealDeps {
  deviceDb: DeviceDb;
  fitter: DeviceFitter;
  freshnessWindowDays: number;
  // The pool of the rule random. Absent reads as random.
  newProfileDevice?: NewProfileDevice;
  now?: Date;
  // Uniform integer in [0, max). Tests pass a seeded one.
  randomBelow?: (max: number) => number;
}

export interface DeviceCandidate {
  row: DeviceRow;
  shortfalls: string[];
}

export interface DeviceMatch {
  fitting: DeviceCandidate[];
  shortfall: DeviceCandidate[];
}

function matchesFilter(row: DeviceRow, filter: DeviceFilter, deps: DeviceDealDeps): boolean {
  if (filter.os && row.os.toLowerCase() !== filter.os.toLowerCase()) return false;
  if (filter.deviceClass && row.deviceClass.toLowerCase() !== filter.deviceClass.toLowerCase()) return false;
  if (filter.chrome && row.chromeVersion.split(".")[0] !== filter.chrome) return false;
  if (filter.freshness === "fresh" && deviceSummary(row, deps.freshnessWindowDays, deps.now).stale) return false;
  return true;
}

// The complete devices that a rule matches, split by host fit. An id names one
// device, complete or not; an unknown id matches nothing.
export function matchDevices(deps: DeviceDealDeps, rule: DeviceRule): DeviceMatch {
  const kind = deps.newProfileDevice ?? "random";
  const rows =
    rule.kind === "id"
      ? [deps.deviceDb.getRow(rule.id)].filter((row): row is DeviceRow => row !== null)
      : deps.deviceDb
          .listRows()
          .filter((row) => (rule.kind === "random" ? inNewProfilePool(row, kind) : row.complete && matchesFilter(row, rule.filter, deps)));
  const match: DeviceMatch = { fitting: [], shortfall: [] };
  for (const row of rows) {
    const candidate = { row, shortfalls: deps.fitter(row.config).shortfalls };
    (candidate.shortfalls.length === 0 ? match.fitting : match.shortfall).push(candidate);
  }
  return match;
}

export interface DealtDevice {
  deviceProfileId: string;
  shortfalls: string[];
}

// The refusal of a rule random that matches no device because the setting narrows its pool, or null.
export function settingPoolMessage(deps: DeviceDealDeps, rule: DeviceRule): string | null {
  const kind = deps.newProfileDevice ?? "random";
  return rule.kind === "random" && kind !== "random" ? noDeviceForSettingMessage(kind) : null;
}

export class NoDeviceMatchError extends Error {}

// One dealer per batch. spread off picks each device independently.
export class DeviceDealer {
  private readonly pools = new Map<string, { candidates: DeviceCandidate[]; queue: DeviceCandidate[] }>();
  private readonly randomBelow: (max: number) => number;

  constructor(
    private readonly deps: DeviceDealDeps,
    private readonly spread: boolean,
  ) {
    this.randomBelow = deps.randomBelow ?? ((max) => randomInt(max));
  }

  deal(rule: DeviceRule): DealtDevice {
    const pool = this.poolFor(rule);
    if (pool.candidates.length === 0) {
      throw new NoDeviceMatchError(settingPoolMessage(this.deps, rule) ?? `no complete device matches the rule "${ruleText(rule)}"`);
    }
    if (!this.spread) return dealt(pool.candidates[this.randomBelow(pool.candidates.length)]!);
    if (pool.queue.length === 0) pool.queue = this.shuffled(pool.candidates);
    return dealt(pool.queue.shift()!);
  }

  private poolFor(rule: DeviceRule): { candidates: DeviceCandidate[]; queue: DeviceCandidate[] } {
    const key = JSON.stringify(rule);
    let pool = this.pools.get(key);
    if (!pool) {
      const match = matchDevices(this.deps, rule);
      pool = { candidates: match.fitting.length > 0 ? match.fitting : match.shortfall, queue: [] };
      this.pools.set(key, pool);
    }
    return pool;
  }

  private shuffled(items: DeviceCandidate[]): DeviceCandidate[] {
    const copy = [...items];
    for (let index = copy.length - 1; index > 0; index--) {
      const other = this.randomBelow(index + 1);
      [copy[index], copy[other]] = [copy[other]!, copy[index]!];
    }
    return copy;
  }
}

function dealt(candidate: DeviceCandidate): DealtDevice {
  return { deviceProfileId: candidate.row.id, shortfalls: candidate.shortfalls };
}

export function shortfallWarning(deviceId: string, shortfalls: string[]): string {
  return `device ${deviceId} has shortfalls on this host, because no fitting device matches: ${shortfalls.join("; ")}`;
}

// The deal inputs of one batch. Absent host compatibility, as with the fake
// engine, no device has a shortfall.
export async function dealDepsFor(ctx: CoreContext): Promise<DeviceDealDeps> {
  const fitter = ctx.hostCompatibility ? await ctx.hostCompatibility.fitter() : () => NO_SHORTFALLS;
  return {
    deviceDb: ctx.deviceDb,
    fitter,
    freshnessWindowDays: ctx.settings.freshnessWindowDays(),
    newProfileDevice: ctx.settings.newProfileDevice(),
  };
}
