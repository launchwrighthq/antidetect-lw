// The lease recovery fields of GET and PATCH /api/settings and SettingsStore.leaseRecovery():
// the defaults, a stored change, and the 422 refusals that name the field and the fix.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInMemoryKeychain } from "@antidetect/proxy";
import { startHarness, type Harness } from "./support/proxyHarness.ts";
import { SettingsStore } from "../src/settingsStore.ts";
import { resolveConfig, settingsDefaults } from "../src/config.ts";

let dir: string;
let harness: Harness;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "antidetect-recovery-settings-"));
  harness = startHarness({ dir, keychain: createInMemoryKeychain() });
});

afterEach(async () => {
  await harness.close();
  await rm(dir, { recursive: true, force: true });
});

function store(): SettingsStore {
  return new SettingsStore(harness.db, resolveConfig({ dataDir: dir, deviceDbPath: join(dir, "devices.db") }), settingsDefaults);
}

describe("lease recovery settings", () => {
  it("reads on, 30 and 300 seconds with no row", async () => {
    const res = await harness.request("GET", "/api/settings");
    expect(res.body).toMatchObject({ leaseRecovery: true, leaseRecoverySeconds: 30, leaseRecoveryMaxSeconds: 300, leaseLaunchRecovery: true });
    expect(store().leaseRecovery()).toEqual({ enabled: true, firstSeconds: 30, maxSeconds: 300, atLaunch: true });
  });

  it("stores a change, and leaseRecovery() reads it", async () => {
    const res = await harness.request("PATCH", "/api/settings", { leaseRecovery: false, leaseRecoverySeconds: 5, leaseRecoveryMaxSeconds: 3600 });
    expect(res).toMatchObject({ status: 200, body: { leaseRecovery: false, leaseRecoverySeconds: 5, leaseRecoveryMaxSeconds: 3600 } });
    expect(store().leaseRecovery()).toEqual({ enabled: false, firstSeconds: 5, maxSeconds: 3600, atLaunch: true });
    const equal = await harness.request("PATCH", "/api/settings", { leaseRecoverySeconds: 600, leaseRecoveryMaxSeconds: 600 });
    expect(equal.body).toMatchObject({ leaseRecoverySeconds: 600, leaseRecoveryMaxSeconds: 600 });
    const launch = await harness.request("PATCH", "/api/settings", { leaseLaunchRecovery: false });
    expect(launch).toMatchObject({ status: 200, body: { leaseLaunchRecovery: false } });
    expect(store().leaseRecovery()).toMatchObject({ atLaunch: false });
  });

  it("refuses a bad value with 422 that names the field and the fix, and stores nothing", async () => {
    const cases: Array<[Record<string, unknown>, string, RegExp]> = [
      [{ leaseRecovery: "yes" }, "leaseRecovery", /leaseRecovery "yes" is not a boolean; send true or false/],
      [{ leaseLaunchRecovery: 1 }, "leaseLaunchRecovery", /leaseLaunchRecovery 1 is not a boolean; send true or false/],
      [{ leaseRecoverySeconds: 4 }, "leaseRecoverySeconds", /leaseRecoverySeconds 4 is not valid; send a whole number of seconds from 5 to 3600/],
      [{ leaseRecoverySeconds: 3601 }, "leaseRecoverySeconds", /from 5 to 3600/],
      [{ leaseRecoverySeconds: 12.5 }, "leaseRecoverySeconds", /leaseRecoverySeconds 12.5/],
      [{ leaseRecoveryMaxSeconds: 20 }, "leaseRecoveryMaxSeconds", /leaseRecoveryMaxSeconds 20 is not valid with leaseRecoverySeconds 30; send a whole number of seconds from 30 to 3600/],
      [{ leaseRecoveryMaxSeconds: 4000 }, "leaseRecoveryMaxSeconds", /from 30 to 3600/],
      [{ leaseRecoverySeconds: 600 }, "leaseRecoverySeconds", /leaseRecoveryMaxSeconds 300 is not valid with leaseRecoverySeconds 600; send a whole number of seconds from 600 to 3600/],
      [{ leaseRecoverySeconds: 60, leaseRecoveryMaxSeconds: 59 }, "leaseRecoveryMaxSeconds", /from 60 to 3600/],
    ];
    for (const [patch, setting, message] of cases) {
      const res = await harness.request("PATCH", "/api/settings", patch);
      expect(res.status, JSON.stringify(patch)).toBe(422);
      expect(res.body).toMatchObject({ code: "invalid_setting", setting });
      expect((res.body as { message: string }).message).toMatch(message);
    }
    expect(store().leaseRecovery()).toEqual({ enabled: true, firstSeconds: 30, maxSeconds: 300, atLaunch: true });
  });

  it("reads a damaged row as its default", () => {
    harness.db.prepare("INSERT INTO settings (key, value) VALUES ('leaseRecoverySeconds', 'abc'), ('leaseRecoveryMaxSeconds', '2')").run();
    expect(store().leaseRecovery()).toEqual({ enabled: true, firstSeconds: 30, maxSeconds: 300, atLaunch: true });
  });
});
