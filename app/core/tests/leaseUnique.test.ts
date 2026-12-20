// Unique and pinned Webshare addresses through the HTTP API: each launch claims an address
// below the holder cap, a short pool fails the launch, a shared address resolves to its
// oldest holder, and a stopped profile keeps its address.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInMemoryKeychain } from "@antidetect/proxy";
import { startHarness, type Harness } from "./support/proxyHarness.ts";
import { WEBSHARE_KEY, WEBSHARE_PASSWORD, setAccountSettings, webshareList, webshareRow } from "./support/leaseFakes.ts";

const WEBSHARE_US = { source: "provider", provider: "webshare", country: "US" };

let dir: string;
let harness: Harness;
let http: ReturnType<typeof webshareList>;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "antidetect-lease-unique-"));
  http = webshareList([webshareRow("198.51.100.1"), webshareRow("198.51.100.2"), webshareRow("198.51.100.3"), webshareRow("198.51.100.9", "DE")]);
  harness = startHarness({ dir, keychain: createInMemoryKeychain({ "proxy-secret/webshare.apiKey": WEBSHARE_KEY }), http });
});

afterEach(async () => {
  for (const body of harness.bodies) for (const value of [WEBSHARE_KEY, WEBSHARE_PASSWORD]) expect(body).not.toContain(value);
  await harness.close();
  await rm(dir, { recursive: true, force: true });
});

async function createProfile(name: string, proxy: object = WEBSHARE_US): Promise<string> {
  const res = await harness.request("POST", "/api/profiles", { name, deviceProfileId: "dev-desktop", proxy });
  expect(res.status).toBe(200);
  return (res.body as { id: string }).id;
}

async function launch(id: string): Promise<{ status: number; body: unknown }> {
  return harness.request("POST", `/api/profiles/${id}/launch`);
}

async function hostOf(id: string): Promise<string> {
  return ((await harness.request("GET", `/api/profiles/${id}/proxy/lease`)).body as { host: string }).host;
}

function holdCounts(): number[] {
  return [...harness.control.addressHolds.holderCounts().values()];
}

describe("unique assignment", () => {
  it("gives 3 profiles on 3 addresses 3 different addresses", async () => {
    setAccountSettings(harness.db, { assignment: "unique" });
    const ids = [await createProfile("A"), await createProfile("B"), await createProfile("C")];
    for (const id of ids) expect((await launch(id)).status).toBe(200);
    const hosts = await Promise.all(ids.map(hostOf));
    expect(new Set(hosts).size).toBe(3);
    expect(hosts.every((host) => host.startsWith("198.51.100.") && host !== "198.51.100.9")).toBe(true);
    expect(holdCounts()).toEqual([1, 1, 1]);
  });

  it("fails the third launch on 2 addresses at cap 1 with the no-free-address message", async () => {
    http.rows.splice(2, 1);
    setAccountSettings(harness.db, { assignment: "unique" });
    const ids = [await createProfile("A"), await createProfile("B"), await createProfile("C")];
    expect((await launch(ids[0]!)).status).toBe(200);
    expect((await launch(ids[1]!)).status).toBe(200);
    const third = await launch(ids[2]!);
    expect(third.status).toBe(502);
    expect((third.body as { message: string }).message).toContain(
      "webshare Default: no free address in US; 2 leases hold 2 addresses at 1 per address",
    );
    expect(holdCounts()).toEqual([1, 1]);
    expect((await harness.request("GET", `/api/profiles/${ids[2]}/proxy/lease`)).status).toBe(404);
  });

  it("holds no address with more than 2 leases at cap 2", async () => {
    http.rows.splice(2, 1);
    setAccountSettings(harness.db, { assignment: "unique", maxPerAddress: 2 });
    const ids: string[] = [];
    for (const name of ["A", "B", "C", "D", "E"]) ids.push(await createProfile(name));
    const statuses: number[] = [];
    for (const id of ids) statuses.push((await launch(id)).status);
    expect(statuses).toEqual([200, 200, 200, 200, 502]);
    expect(holdCounts()).toEqual([2, 2]);
  });

  it("never gives two launches at once one address", async () => {
    setAccountSettings(harness.db, { assignment: "unique" });
    const ids = [await createProfile("A"), await createProfile("B"), await createProfile("C")];
    const results = await Promise.all(ids.map(launch));
    expect(results.map((result) => result.status)).toEqual([200, 200, 200]);
    expect(new Set(await Promise.all(ids.map(hostOf))).size).toBe(3);
  });

  it("keeps a shared address for its oldest holder and moves the newer one with an exit_changed event", async () => {
    http.rows.splice(1, 2);
    const older = await createProfile("Older");
    const newer = await createProfile("Newer");
    expect((await launch(older)).status).toBe(200);
    expect((await launch(newer)).status).toBe(200);
    await harness.request("POST", `/api/profiles/${older}/stop`);
    await harness.request("POST", `/api/profiles/${newer}/stop`);
    expect(await hostOf(older)).toBe("198.51.100.1");
    expect(await hostOf(newer)).toBe("198.51.100.1");
    harness.db.prepare("UPDATE proxy_address_holds SET claimed_at = ? WHERE profile_id = ?").run("2026-01-01T00:00:00.000Z", older);
    harness.db.prepare("UPDATE proxy_address_holds SET claimed_at = ? WHERE profile_id = ?").run("2026-01-02T00:00:00.000Z", newer);
    const newerExit = ((await harness.request("GET", `/api/profiles/${newer}/proxy/lease`)).body as { exitIp: string }).exitIp;

    setAccountSettings(harness.db, { assignment: "unique" });
    http.rows.push(webshareRow("198.51.100.2"));
    expect((await launch(newer)).status).toBe(200);
    expect((await launch(older)).status).toBe(200);
    expect(await hostOf(older)).toBe("198.51.100.1");
    expect(await hostOf(newer)).toBe("198.51.100.2");

    const events = (await harness.request("GET", `/api/profiles/${newer}/proxy/events`)).body as {
      fault: string;
      reason: string | null;
      fromExit: string | null;
      toExit: string | null;
    }[];
    const lease = (await harness.request("GET", `/api/profiles/${newer}/proxy/lease`)).body as { exitIp: string };
    expect(events[0]).toMatchObject({ fault: "exit_changed", reason: "unique", fromExit: newerExit, toExit: lease.exitIp });
    expect(events[1]).toMatchObject({ fault: "acquired", reason: null });
    const olderFaults = ((await harness.request("GET", `/api/profiles/${older}/proxy/events`)).body as { fault: string }[]).map((e) => e.fault);
    expect(olderFaults[0]).toBe("reused");
    expect(holdCounts().sort()).toEqual([1, 1]);
  });

  it("gives a stopped and relaunched profile the same address", async () => {
    setAccountSettings(harness.db, { assignment: "unique" });
    const id = await createProfile("Pinned");
    await launch(id);
    const first = await hostOf(id);
    await harness.request("POST", `/api/profiles/${id}/stop`);
    expect(holdCounts()).toEqual([1]);
    await launch(id);
    expect(await hostOf(id)).toBe(first);
    expect(harness.relayManagers.at(-1)!.current()!.host).toBe(first);
  });

  it("moves a stopped pinned profile to another free address on each manual renew", async () => {
    setAccountSettings(harness.db, { assignment: "unique" });
    const id = await createProfile("Renewed");
    await launch(id);
    await harness.request("POST", `/api/profiles/${id}/stop`);
    const seen = [await hostOf(id)];
    for (let renewal = 0; renewal < 2; renewal += 1) {
      const res = await harness.request("POST", `/api/profiles/${id}/proxy/renew`);
      expect(res.status).toBe(200);
      const host = await hostOf(id);
      expect(host).not.toBe(seen.at(-1));
      expect(harness.control.addressHolds.holdOf(id, "")).toMatchObject({ host });
      seen.push(host);
    }
    expect(holdCounts()).toEqual([1]);
  });

  it("keeps a stopped pinned profile's address when a full pool refuses its manual renew", async () => {
    setAccountSettings(harness.db, { assignment: "unique" });
    const [a, b, c] = [await createProfile("A"), await createProfile("B"), await createProfile("C")];
    for (const id of [a, b, c]) expect((await launch(id)).status).toBe(200);
    const held = await hostOf(a);
    await harness.request("POST", `/api/profiles/${a}/stop`);
    const refused = await harness.request("POST", `/api/profiles/${a}/proxy/renew`);
    expect(refused.status).toBe(502);
    expect(JSON.stringify(refused.body)).toContain("no free address in US other than the one it holds");
    expect(await hostOf(a)).toBe(held);
    expect(harness.control.addressHolds.holdOf(a, "")).toMatchObject({ host: held });
    expect((await launch(await createProfile("D"))).status).toBe(502);
    expect((await launch(a)).status).toBe(200);
    expect(await hostOf(a)).toBe(held);
  });

  it("keeps the stored address and its hold when a relaunch fails in an outage", async () => {
    setAccountSettings(harness.db, { assignment: "unique" });
    const id = await createProfile("Outage");
    await launch(id);
    const first = await hostOf(id);
    await harness.request("POST", `/api/profiles/${id}/stop`);
    const answer = harness.checker.check;
    harness.checker.check = async () => ({
      reachable: false,
      timezoneMismatch: false,
      dnsThroughProxy: false,
      webrtcExitOnly: true,
      error: "cannot reach the HTTP proxy: connect timed out",
      errorCode: "ETIMEDOUT",
    });
    expect((await launch(id)).status).toBe(502);
    expect(await hostOf(id)).toBe(first);
    expect(harness.control.addressHolds.holdOf(id, "")).toMatchObject({ host: first });
    harness.checker.check = answer;
    expect((await launch(id)).status).toBe(200);
    expect(await hostOf(id)).toBe(first);
  });
});

describe("the policy of a profile on a unique account", () => {
  it("gives a profile with no policy the account behavior: pinned, and the same address after a timeout", async () => {
    setAccountSettings(harness.db, { assignment: "unique" });
    const id = await createProfile("No policy");
    await launch(id);
    const lease = (await harness.request("GET", `/api/profiles/${id}/proxy/lease`)).body as Record<string, unknown>;
    expect(lease).toMatchObject({ pinned: true, assignment: "unique", recovering: false, recoveringSince: null, nextAttemptAt: null });
    const manager = harness.relayManagers[0]!;
    const before = manager.current()!;
    expect(await manager.fault("timeout")).toMatchObject({ host: before.host, port: before.port });
    expect(await hostOf(id)).toBe(before.host);
  });

  it("lets a profile onFault override the account", async () => {
    setAccountSettings(harness.db, { assignment: "unique" });
    const id = await createProfile("Override", { ...WEBSHARE_US, policy: { onFault: "next" } });
    await launch(id);
    const lease = (await harness.request("GET", `/api/profiles/${id}/proxy/lease`)).body as Record<string, unknown>;
    expect(lease).toMatchObject({ pinned: false, assignment: "unique" });
    const manager = harness.relayManagers[0]!;
    const before = manager.current()!.host;
    const after = await manager.fault("timeout");
    expect(after!.host).not.toBe(before);
    expect(holdCounts()).toEqual([1]);
    expect(harness.control.addressHolds.holdersOf({ host: after!.host, port: 6000 })).toHaveLength(1);
  });

  it("reports a random account as not pinned, and holds its address too", async () => {
    const id = await createProfile("Random");
    await launch(id);
    const lease = (await harness.request("GET", `/api/profiles/${id}/proxy/lease`)).body as Record<string, unknown>;
    expect(lease).toMatchObject({ pinned: false, assignment: "random" });
    expect(holdCounts()).toEqual([1]);
  });

  it("drops the hold when the profile changes to another proxy", async () => {
    setAccountSettings(harness.db, { assignment: "unique" });
    const id = await createProfile("Moves");
    await launch(id);
    await harness.request("POST", `/api/profiles/${id}/stop`);
    expect(holdCounts()).toEqual([1]);
    await harness.request("PATCH", `/api/profiles/${id}`, { proxy: { ...WEBSHARE_US, country: "DE" } });
    expect(holdCounts()).toEqual([]);
  });
});
