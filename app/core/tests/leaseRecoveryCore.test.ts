// The core side of lease recovery: the lease row stays as the recovery base, the lease route
// and the proxy state report the recovery, the check route checks the base, a network code of
// the lease check ends a round at once, and a core start ends every recovery. A manual clock
// drives the rounds.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDatabase, SqliteProfileStore, type Db } from "@antidetect/profiles";
import { createInMemoryKeychain, type KeychainStore, type LeaseManager } from "@antidetect/proxy";
import { createProxyControl, ProxyStore, type ProxyControl } from "../src/index.ts";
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
const MINUTE = 60 * SECOND;

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "antidetect-lease-recovery-"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

interface World {
  db: Db;
  keychain: KeychainStore;
  proxyStore: ProxyStore;
  control: ProxyControl;
  clock: ManualClock;
  checker: OutageChecker;
  http: ReturnType<typeof webshareList>;
  profileId: string;
  manager: LeaseManager;
  controlFor(recovery: boolean): ProxyControl;
  close(): void;
}

async function world(recovery: boolean): Promise<World> {
  const db = openDatabase(join(dir, "app.db"));
  const keychain = createInMemoryKeychain({ "proxy-secret/webshare.apiKey": WEBSHARE_KEY });
  const proxyStore = new ProxyStore(db, keychain);
  const http = webshareList([webshareRow("198.51.100.1"), webshareRow("198.51.100.2")]);
  const clock = manualClock();
  const checker = outageChecker();
  const config = sourceConfigFromInput({ source: "provider", provider: "webshare", country: "US" });
  const proxyId = await proxyStore.create({ source: "provider", config });
  const profileId = (await new SqliteProfileStore({ db, dataRoot: dir }).create({ name: "R", deviceProfileId: "dev", proxyId })).id;
  setAccountSettings(db, { assignment: "unique" });
  const controlFor = (on: boolean): ProxyControl =>
    createProxyControl({
      db,
      keychain,
      proxyStore,
      checker,
      identityFor: async () => ({ userAgent: "Mozilla/5.0 Test", acceptLanguage: "en-US" }),
      http,
      clock,
      sleep: async () => {},
      recoverySettings: () => ({ enabled: on, firstSeconds: 30, maxSeconds: 120 }),
    });
  const control = controlFor(recovery);
  const launched = await control.proxyLeases.launch(profileId, proxyId, null);
  const manager = launched!.manager;
  return { db, keychain, proxyStore, control, clock, checker, http, profileId, manager, controlFor, close: () => (manager.stop(), db.close()) };
}

describe("lease recovery in the core", () => {
  it("keeps the base row and its hold through a 20-minute outage, then the same address returns", async () => {
    const w = await world(true);
    const base = w.manager.current()!;
    w.checker.down = "ETIMEDOUT";
    expect(await w.manager.fault("timeout")).toBeNull();

    expect(w.manager.state()).toBe("recovering");
    expect(w.manager.current()).toBeNull();
    const since = new Date(w.clock.now()).toISOString();
    expect(w.control.proxyLeases.state(w.profileId)).toBe("recovering");
    expect(w.control.proxyLeases.lease(w.profileId)).toMatchObject({
      host: base.host,
      recovering: true,
      recoveringSince: since,
      nextAttemptAt: new Date(w.clock.now() + 30 * SECOND).toISOString(),
      pinned: true,
      assignment: "unique",
      lastFault: "timeout",
    });
    expect(await w.control.proxyLeases.leaseConfig(w.profileId)).toMatchObject({ host: base.host, password: base.password });
    expect(w.control.addressHolds.holdersOf(base)).toHaveLength(1);

    // The gap doubles from 30 s to the 120 s cap.
    const gaps: number[] = [];
    for (let elapsed = 0; elapsed < 20 * MINUTE; ) {
      const next = Date.parse(w.control.proxyLeases.lease(w.profileId).nextAttemptAt!);
      const gap = next - w.clock.now();
      gaps.push(gap / SECOND);
      await w.clock.advance(gap);
      elapsed += gap;
      expect(w.manager.current()).toBeNull();
      expect(w.control.addressHolds.holdersOf(base)).toHaveLength(1);
    }
    expect(gaps.slice(0, 4)).toEqual([30, 60, 120, 120]);
    expect(w.control.proxyLeases.lease(w.profileId)).toMatchObject({ recovering: true, recoveringSince: since });

    w.checker.down = null;
    await w.clock.advance(120 * SECOND);
    await settle(() => w.manager.state() === "ok");
    expect(w.manager.current()).toMatchObject({ host: base.host, port: base.port });
    expect(w.control.proxyLeases.lease(w.profileId)).toMatchObject({ host: base.host, recovering: false, recoveringSince: null, nextAttemptAt: null });
    expect(w.control.proxyLeases.state(w.profileId)).toBe("ok");
    const faults = w.control.proxyLeases.events(w.profileId).map((event) => event.fault);
    expect(faults).toEqual(["recovered", "timeout", "acquired"]);
    w.close();
  });

  it("with recovery off, fails for good and deletes the lease row and the hold", async () => {
    const w = await world(false);
    const base = w.manager.current()!;
    w.checker.down = "ETIMEDOUT";
    expect(await w.manager.fault("timeout")).toBeNull();
    expect(w.manager.state()).toBe("fail");
    expect(w.control.proxyLeases.state(w.profileId)).toBe("fail");
    expect(() => w.control.proxyLeases.lease(w.profileId)).toThrow(/has no stored proxy lease/);
    expect(w.control.addressHolds.holdersOf(base)).toEqual([]);
    w.close();
  });

  it("ends a round at once on a network code of the lease check, and counts no try", async () => {
    const w = await world(true);
    const base = w.manager.current()!;
    const before = w.checker.configs.length;
    w.checker.down = "EAI_AGAIN";
    await w.manager.fault("timeout");
    expect(w.checker.configs.length - before).toBe(1);
    expect(w.manager.state()).toBe("recovering");
    expect(w.manager.recovery()!.base).toMatchObject({ host: base.host });
    w.checker.down = null;
    await w.clock.advance(30 * SECOND);
    await settle(() => w.manager.state() === "ok");
    expect(w.manager.current()).toMatchObject({ host: base.host });
    w.close();
  });

  it("ends the recovery on stop and keeps the row and the hold for the next launch", async () => {
    const w = await world(true);
    const base = w.manager.current()!;
    w.checker.down = "ETIMEDOUT";
    await w.manager.fault("timeout");
    w.manager.stop();
    const checks = w.checker.configs.length;
    await w.clock.advance(10 * MINUTE);
    expect(w.checker.configs.length).toBe(checks);
    expect(w.control.proxyLeases.lease(w.profileId)).toMatchObject({ host: base.host, recovering: false, nextAttemptAt: null });
    expect(w.control.proxyLeases.state(w.profileId)).toBe("warn");
    expect(w.control.addressHolds.holdersOf(base)).toHaveLength(1);
    w.db.close();
  });

  it("reports no recovering row after a core start", async () => {
    const w = await world(true);
    w.checker.down = "ETIMEDOUT";
    await w.manager.fault("timeout");
    expect(w.control.proxyLeases.state(w.profileId)).toBe("recovering");
    const restarted = w.controlFor(true);
    expect(restarted.proxyLeases.state(w.profileId)).not.toBe("recovering");
    expect(restarted.proxyLeases.lease(w.profileId)).toMatchObject({ recovering: false, recoveringSince: null, nextAttemptAt: null });
    w.close();
  });
});

describe("the lease and check routes while recovering", () => {
  it("report recovering and check the recovery base", async () => {
    const http = webshareList([webshareRow("198.51.100.1"), webshareRow("198.51.100.2")]);
    const checker = outageChecker();
    const keychain = createInMemoryKeychain({ "proxy-secret/webshare.apiKey": WEBSHARE_KEY });
    const harness = startHarness({ dir, keychain, http, checker });
    setAccountSettings(harness.db, { assignment: "unique" });
    // The test core runs no recovery, so the profile policy turns it on.
    const created = await harness.request("POST", "/api/profiles", {
      name: "Outage",
      deviceProfileId: "dev-desktop",
      proxy: { source: "provider", provider: "webshare", country: "US", policy: { recovery: true, recoverySeconds: 5 } },
    });
    const id = (created.body as { id: string }).id;
    expect((await harness.request("POST", `/api/profiles/${id}/launch`)).status).toBe(200);
    const manager = harness.relayManagers[0]!;
    const base = manager.current()!;

    checker.down = "ETIMEDOUT";
    await manager.fault("timeout");
    const lease = (await harness.request("GET", `/api/profiles/${id}/proxy/lease`)).body as Record<string, unknown>;
    expect(lease).toMatchObject({ host: base.host, recovering: true, pinned: true, assignment: "unique" });
    expect(lease.recoveringSince).toEqual(expect.any(String));
    expect(lease.nextAttemptAt).toEqual(expect.any(String));
    const list = (await harness.request("GET", "/api/profiles")).body as { id: string; proxyState: string }[];
    expect(list.find((profile) => profile.id === id)!.proxyState).toBe("recovering");

    const during = await harness.request("POST", `/api/profiles/${id}/proxy/check`);
    expect(during.status).toBe(200);
    expect(during.body).toMatchObject({ reachable: false });
    expect(checker.configs.at(-1)).toMatchObject({ host: base.host, port: base.port });

    checker.down = null;
    const after = await harness.request("POST", `/api/profiles/${id}/proxy/check`);
    expect(after.body).toMatchObject({ reachable: true });
    expect(checker.configs.at(-1)).toMatchObject({ host: base.host });

    manager.wake();
    await settle(() => manager.state() === "ok");
    const events = (await harness.request("GET", `/api/profiles/${id}/proxy/events`)).body as { fault: string }[];
    expect(events[0]!.fault).toBe("recovered");
    expect((await harness.request("GET", `/api/profiles/${id}/proxy/lease`)).body).toMatchObject({ host: base.host, recovering: false });
    await harness.close();
  });
});
