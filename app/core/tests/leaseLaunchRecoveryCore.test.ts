// Recovery at launch in the core: a launch on a stored pinned lease whose checks fail on a
// network fault or a timeout opens in recovery with the region of its last passed check, and
// the setting resolves from the profile, the account and the core. A manual clock drives the
// rounds.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDatabase, SqliteProfileStore, type Db } from "@antidetect/profiles";
import { createInMemoryKeychain, type ProxyCheckResult } from "@antidetect/proxy";
import { createProxyControl, ProxyStore, type ProxyControl } from "../src/index.ts";
import type { PolicyInput } from "../src/proxySourceConfig.ts";
import { sourceConfigFromInput } from "../src/proxySourceConfig.ts";
import { startHarness } from "./support/proxyHarness.ts";
import {
  WEBSHARE_KEY,
  manualClock,
  outageChecker,
  setAccountSettings,
  settle,
  webshareList,
  webshareRow,
  type ManualClock,
  type OutageChecker,
} from "./support/leaseFakes.ts";

const SECOND = 1000;

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "antidetect-launch-recovery-"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

interface Levels {
  core: boolean;
  account?: boolean | null;
  profile?: PolicyInput;
}

interface World {
  db: Db;
  control: ProxyControl;
  clock: ManualClock;
  checker: OutageChecker;
  profileId: string;
  proxyId: string;
  close(): void;
}

// A profile on a unique Webshare account whose first launch passed and stopped.
async function world(levels: Levels): Promise<World> {
  const db = openDatabase(join(dir, "app.db"));
  const keychain = createInMemoryKeychain({ "proxy-secret/webshare.apiKey": WEBSHARE_KEY });
  const proxyStore = new ProxyStore(db, keychain);
  const http = webshareList([webshareRow("198.51.100.1"), webshareRow("198.51.100.2")]);
  const clock = manualClock();
  const checker = outageChecker();
  const input = { source: "provider" as const, provider: "webshare" as const, country: "US", ...(levels.profile ? { policy: levels.profile } : {}) };
  const proxyId = await proxyStore.create({ source: "provider", config: sourceConfigFromInput(input) });
  const profileId = (await new SqliteProfileStore({ db, dataRoot: dir }).create({ name: "L", deviceProfileId: "dev", proxyId })).id;
  setAccountSettings(db, { assignment: "unique" });
  if (levels.account !== undefined) {
    db.prepare("UPDATE proxy_account_settings SET launch_recovery = ?").run(levels.account === null ? null : levels.account ? 1 : 0);
  }
  const control = createProxyControl({
    db,
    keychain,
    proxyStore,
    checker,
    identityFor: async () => ({ userAgent: "Mozilla/5.0 Test", acceptLanguage: "en-US" }),
    http,
    clock,
    sleep: async () => {},
    recoverySettings: () => ({ enabled: true, firstSeconds: 30, maxSeconds: 120, atLaunch: levels.core }),
  });
  const first = await control.proxyLeases.launch(profileId, proxyId, null);
  first!.manager.stop();
  return { db, control, clock, checker, profileId, proxyId, close: () => db.close() };
}

describe("a launch in an outage", () => {
  it("opens in recovery on a network fault, with the saved region, and the same address returns", async () => {
    const w = await world({ core: true });
    const stored = w.control.proxyLeases.lease(w.profileId);
    w.checker.down = "EAI_AGAIN";
    const launched = (await w.control.proxyLeases.launch(w.profileId, w.proxyId, null))!;

    expect(launched.manager.state()).toBe("recovering");
    expect(launched.manager.current()).toBeNull();
    expect(launched.checked).toBeNull();
    expect(launched.exit).toEqual({ timezone: "America/Chicago", geo: null });
    expect(launched.recovery).toMatchObject({ fault: "network", base: { host: stored.host, port: stored.port } });
    expect(w.control.proxyLeases.launchRecovery(w.profileId)).toEqual({
      state: "recovering",
      recoveringSince: expect.any(String),
      nextAttemptAt: new Date(w.clock.now() + 30 * SECOND).toISOString(),
    });
    expect(w.control.proxyLeases.events(w.profileId)[0]).toMatchObject({ fault: "network", recovering: true });

    w.checker.down = null;
    await w.clock.advance(30 * SECOND);
    await settle(() => launched.manager.state() === "ok");
    expect(launched.manager.current()).toMatchObject({ host: stored.host, port: stored.port });
    expect(w.control.proxyLeases.launchRecovery(w.profileId)).toBeNull();
    expect(w.control.proxyLeases.events(w.profileId)[0]).toMatchObject({ fault: "recovered" });
    launched.manager.stop();
    w.close();
  });

  it("opens in recovery on timeouts of a pinned lease", async () => {
    const w = await world({ core: true });
    w.checker.down = "ETIMEDOUT";
    const launched = (await w.control.proxyLeases.launch(w.profileId, w.proxyId, null))!;
    expect(launched.recovery).toMatchObject({ fault: "timeout" });
    launched.manager.stop();
    w.close();
  });

  it("fails with 502 when the proxy rejects the login, and keeps the stored lease", async () => {
    const w = await world({ core: true });
    const reach = w.checker.check.bind(w.checker);
    w.checker.check = async (config, timezone, signal): Promise<ProxyCheckResult> => {
      if (w.checker.down === null) return reach(config, timezone, signal);
      return { reachable: false, timezoneMismatch: false, dnsThroughProxy: false, webrtcExitOnly: true, error: "rejected (HTTP 407)", errorStatus: 407 };
    };
    w.checker.down = "407";
    await expect(w.control.proxyLeases.launch(w.profileId, w.proxyId, null)).rejects.toMatchObject({ statusCode: 502 });
    expect(w.control.proxyLeases.state(w.profileId)).not.toBe("recovering");
    expect(w.control.proxyLeases.lease(w.profileId).recovering).toBe(false);
    w.close();
  });

  it("fails with 502 when no passed check saved the exit region", async () => {
    const w = await world({ core: true });
    w.db.prepare("UPDATE proxy_leases SET exit_region = NULL").run();
    w.checker.down = "EAI_AGAIN";
    await expect(w.control.proxyLeases.launch(w.profileId, w.proxyId, null)).rejects.toMatchObject({ statusCode: 502 });
    w.close();
  });

  it("never opens a proxy rule lease in recovery", async () => {
    const w = await world({ core: true });
    const rule = await w.control.proxyLeases.launch(w.profileId, w.proxyId, null, "rule-1");
    rule!.manager.stop();
    w.checker.down = "EAI_AGAIN";
    await expect(w.control.proxyLeases.launch(w.profileId, w.proxyId, null, "rule-1")).rejects.toMatchObject({ statusCode: 502 });
    w.close();
  });
});

describe("the launch recovery setting", () => {
  const cases: Array<[string, Levels, boolean]> = [
    ["the core value with no account or profile value", { core: true }, true],
    ["the core off", { core: false }, false],
    ["the account off over the core on", { core: true, account: false }, false],
    ["the account on over the core off", { core: false, account: true }, true],
    ["the account null inherits the core", { core: false, account: null }, false],
    ["the profile on over the account off", { core: true, account: false, profile: { launchRecovery: true } }, true],
    ["the profile off over the core on", { core: true, profile: { launchRecovery: false } }, false],
    ["recovery off at the profile, launch recovery on", { core: true, profile: { recovery: false, launchRecovery: true } }, false],
  ];
  for (const [name, levels, opens] of cases) {
    it(`${opens ? "opens" : "fails"} with ${name}`, async () => {
      const w = await world(levels);
      w.checker.down = "EAI_AGAIN";
      const launch = w.control.proxyLeases.launch(w.profileId, w.proxyId, null);
      if (opens) {
        const launched = (await launch)!;
        expect(launched.manager.state()).toBe("recovering");
        launched.manager.stop();
      } else {
        await expect(launch).rejects.toMatchObject({ statusCode: 502 });
      }
      w.close();
    });
  }
});

describe("the launch route in an outage", () => {
  it("answers 200 with the proxy recovery, reports recovering, and carries traffic after it", async () => {
    const http = webshareList([webshareRow("198.51.100.1"), webshareRow("198.51.100.2")]);
    const checker = outageChecker();
    const keychain = createInMemoryKeychain({ "proxy-secret/webshare.apiKey": WEBSHARE_KEY });
    const harness = startHarness({ dir, keychain, http, checker });
    setAccountSettings(harness.db, { assignment: "unique" });
    // The test core runs no recovery, so the profile policy turns both on.
    const created = await harness.request("POST", "/api/profiles", {
      name: "Outage launch",
      deviceProfileId: "dev-desktop",
      proxy: { source: "provider", provider: "webshare", country: "US", policy: { recovery: true, recoverySeconds: 5, launchRecovery: true } },
    });
    const id = (created.body as { id: string }).id;
    const first = await harness.request("POST", `/api/profiles/${id}/launch`);
    expect(first.status).toBe(200);
    expect(first.body).not.toHaveProperty("proxy");
    const base = harness.relayManagers[0]!.current()!;
    expect((await harness.request("POST", `/api/profiles/${id}/stop`)).status).toBe(200);

    checker.down = "EAI_AGAIN";
    const opened = await harness.request("POST", `/api/profiles/${id}/launch`);
    expect(opened.status).toBe(200);
    expect(opened.body).toMatchObject({ proxy: { state: "recovering", recoveringSince: expect.any(String), nextAttemptAt: expect.any(String) } });
    const manager = harness.relayManagers[1]!;
    expect([manager.state(), manager.current()]).toEqual(["recovering", null]);
    const list = (await harness.request("GET", "/api/profiles")).body as { id: string; proxyState: string }[];
    expect(list.find((profile) => profile.id === id)!.proxyState).toBe("recovering");
    const events = (await harness.request("GET", `/api/profiles/${id}/proxy/events`)).body as { fault: string; recovering?: boolean }[];
    expect(events[0]).toMatchObject({ fault: "network", recovering: true });

    checker.down = null;
    manager.wake();
    await settle(() => manager.state() === "ok");
    expect(manager.current()).toMatchObject({ host: base.host, port: base.port });
    expect((await harness.request("GET", `/api/profiles/${id}/proxy/lease`)).body).toMatchObject({ host: base.host, recovering: false });
    await harness.close();
  });
});
