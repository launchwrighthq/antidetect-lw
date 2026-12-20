// Fakes for the unique assignment and lease recovery tests: a Webshare list whose rows a test
// changes, a checker that a test takes down and up, a manual clock, and account settings.

import type { Db } from "@antidetect/profiles";
import type { JsonHttpClient, LeaseClock, ProxyCheckResult } from "@antidetect/proxy";
import { stubLeaseChecker } from "./proxyHarness.ts";

export const WEBSHARE_KEY = "webshare-key-SECRET-3391";
export const WEBSHARE_PASSWORD = "webshare-row-SECRET-7720";

export interface WebshareRow {
  proxy_address: string;
  port: number;
  username: string;
  password: string;
  country_code: string;
  valid: boolean;
}

export function webshareRow(host: string, country = "US", port = 6000): WebshareRow {
  return { proxy_address: host, port, username: "ws-user", password: WEBSHARE_PASSWORD, country_code: country, valid: true };
}

export function webshareList(rows: WebshareRow[]): JsonHttpClient & { rows: WebshareRow[]; calls: string[] } {
  const calls: string[] = [];
  return {
    rows,
    calls,
    async getJson(url) {
      calls.push(url);
      return { status: 200, body: { next: null, results: rows } };
    },
  };
}

export type OutageChecker = ReturnType<typeof stubLeaseChecker> & {
  // Set, every check fails with this socket code.
  down: string | null;
};

export function outageChecker(country = "US"): OutageChecker {
  const checker = Object.assign(stubLeaseChecker(country), { down: null as string | null });
  const reach = checker.check.bind(checker);
  checker.check = async (config, timezone, signal): Promise<ProxyCheckResult> => {
    if (checker.down === null) return reach(config, timezone, signal);
    checker.configs.push(config);
    const failed: ProxyCheckResult = { reachable: false, timezoneMismatch: false, dnsThroughProxy: false, webrtcExitOnly: true };
    return { ...failed, error: `connect failed: ${checker.down}`, errorCode: checker.down };
  };
  return checker;
}

export interface ManualClock extends LeaseClock {
  advance(ms: number): Promise<void>;
}

export function manualClock(start = Date.parse("2026-01-01T00:00:00Z")): ManualClock {
  let time = start;
  let nextId = 1;
  const timers = new Map<number, { at: number; run: () => void }>();
  return {
    now: () => time,
    setTimeout(run, ms) {
      timers.set(nextId, { at: time + ms, run });
      return nextId++;
    },
    clearTimeout: (id) => void timers.delete(id as number),
    async advance(ms) {
      time += ms;
      for (const [id, timer] of [...timers]) {
        if (timer.at > time) continue;
        timers.delete(id);
        timer.run();
      }
      for (let turn = 0; turn < 20; turn += 1) await new Promise((resolve) => setImmediate(resolve));
    },
  };
}

// The settings row of a provider account, as the account PATCH route writes it.
export function setAccountSettings(
  db: Db,
  settings: { assignment: "random" | "unique"; maxPerAddress?: number; onFault?: "same" | "next" },
  provider = "webshare",
  slug = "default",
): void {
  db.prepare(
    `INSERT INTO proxy_account_settings (provider, slug, assignment, max_per_address, on_fault) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(provider, slug) DO UPDATE SET assignment = excluded.assignment, max_per_address = excluded.max_per_address,
       on_fault = excluded.on_fault`,
  ).run(provider, slug, settings.assignment, settings.maxPerAddress ?? 1, settings.onFault ?? null);
}

// Lets the promises of a background round settle.
export async function settle(until: () => boolean, turns = 200): Promise<void> {
  for (let turn = 0; turn < turns && !until(); turn += 1) await new Promise((resolve) => setImmediate(resolve));
}
