// The createMany planner of "Create several" (bulk-actions spec 2.11, D3, D17,
// D18) over real stores.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { planCreateMany } from "../src/createMany.ts";
import { catalogDevices, runItems, startCreateHarness, type CreateHarness } from "./support/createHarness.ts";

describe("createMany", () => {
  let core: CreateHarness;

  beforeEach(async () => {
    core = await startCreateHarness();
  });

  afterEach(async () => {
    await core.dispose();
  });

  it("creates 12 profiles with the pattern, group, locale, notes and a spread of devices (D17)", async () => {
    const plan = await planCreateMany(core.deps(), {
      count: 12,
      namePattern: "Shopper-US-{n}",
      startNumber: 7,
      group: "Shop US",
      device: "os=Windows",
      locale: "en-US",
      notes: "Etsy seller",
    });
    expect(plan.items.map((item) => item.label)).toEqual(Array.from({ length: 12 }, (_, index) => `Shopper-US-${String(7 + index).padStart(2, "0")}`));

    await runItems(plan);
    const profiles = await core.api.listProfiles();
    expect(profiles).toHaveLength(12);
    expect(new Set(profiles.map((profile) => profile.groupName))).toEqual(new Set(["Shop US"]));
    expect(new Set(profiles.map((profile) => profile.locale))).toEqual(new Set(["en-US"]));
    const stored = await Promise.all(profiles.map((profile) => core.ctx.profiles.get(profile.id)));
    expect(new Set(stored.map((profile) => profile!.notes))).toEqual(new Set(["Etsy seller"]));
    const devices = new Map<string, number>();
    for (const profile of stored) devices.set(profile!.deviceProfileId, (devices.get(profile!.deviceProfileId) ?? 0) + 1);
    expect(devices.size).toBe(8);
    expect(plan.storedParams).toMatchObject({ count: 12, namePattern: "Shopper-US-{n}", startNumber: 7, device: "os=Windows", proxy: { mode: "none" } });
  });

  it("starts at the next free number of the pattern (D18)", async () => {
    for (const name of ["Profile 1", "Profile 2", "Profile 3", "Other 9"]) await core.api.createProfile({ name });
    const plan = await planCreateMany(core.deps(), { count: 2, namePattern: "Profile {n}" });
    expect(plan.items.map((item) => item.label)).toEqual(["Profile 4", "Profile 5"]);
    expect(plan.storedParams.startNumber).toBe(4);
  });

  it("gives the same profile as createProfile for a batch of one (D3)", async () => {
    const group = await core.api.createGroup("Parity");
    const [device] = catalogDevices("Windows", 1);
    const single = await core.api.createProfile({
      name: "Solo 1",
      deviceProfileId: device!.id,
      groupId: group.id,
      notes: "same",
      proxy: { type: "SOCKS5", host: "203.0.113.5", port: 1080, username: "su", password: "sp" },
      options: { locale: "de-DE" },
    });
    const plan = await planCreateMany(core.deps(), {
      count: 1,
      namePattern: "Solo {n}",
      startNumber: 1,
      group: { groupId: group.id },
      device: { id: device!.id },
      locale: "de-DE",
      notes: "same",
      proxy: { mode: "each", lines: ["socks5://su:sp@203.0.113.5:1080"] },
    });
    const [outcome] = await runItems(plan);
    const batchId = (outcome as { resultProfileId: string }).resultProfileId;

    const view = async (id: string) => {
      const { id: _id, ...summary } = (await core.api.listProfiles()).find((profile) => profile.id === id)!;
      const profile = (await core.ctx.profiles.get(id))!;
      const proxy = core.ctx.proxyStore.record(profile.proxyId!)!;
      return {
        summary,
        notes: profile.notes,
        device: profile.deviceProfileId,
        options: core.ctx.profileOptions.get(id),
        proxy: { type: proxy.type, host: proxy.host, port: proxy.port, username: proxy.username },
        secret: await core.ctx.proxyStore.toProxyConfig(profile.proxyId!),
      };
    };
    expect(await view(batchId)).toEqual(await view(single.id));
  });

  it("deals proxies one each or round robin, with one row per profile", async () => {
    const lines = ["203.0.113.1:8000:a:1", "203.0.113.2:8000:b:2"];
    const robin = await planCreateMany(core.deps(), { count: 3, namePattern: "R {n}", proxy: { mode: "roundRobin", lines } });
    expect(robin.items.map((item) => item.proxyLabel)).toEqual(["HTTP 203.0.113.1:8000", "HTTP 203.0.113.2:8000", "HTTP 203.0.113.1:8000"]);
    await runItems(robin);
    expect(core.db.prepare("SELECT COUNT(*) AS count FROM proxies").get()).toEqual({ count: 3 });

    const each = await planCreateMany(core.deps(), { count: 1, namePattern: "E {n}", proxy: { mode: "each", lines } });
    expect(each.storedParams.proxy).toEqual({ mode: "each", lines: 2, unusedLines: 1 });
    expect(JSON.stringify(each.storedParams)).not.toContain("203.0.113");
  });

  it("refuses bad params before any write", async () => {
    const deps = core.deps();
    const refused = (params: Record<string, unknown>) => planCreateMany(deps, { count: 5, namePattern: "P {n}", ...params });

    await expect(refused({ namePattern: "No slot" })).rejects.toMatchObject({ statusCode: 422, code: "invalid_params" });
    await expect(refused({ count: 0 })).rejects.toMatchObject({ statusCode: 422, code: "invalid_params" });
    await expect(refused({ count: 1001 })).rejects.toMatchObject({ statusCode: 413, code: "too_many_items" });
    await expect(refused({ locale: "xx-XX" })).rejects.toMatchObject({ code: "invalid_params" });
    await expect(refused({ device: "os=Plan9" })).rejects.toMatchObject({ code: "invalid_params" });
    await expect(refused({ group: { groupId: "no-such-group" } })).rejects.toMatchObject({ code: "invalid_params" });
    await expect(refused({ proxy: { mode: "each", lines: ["203.0.113.1:80", "203.0.113.2:80", "203.0.113.3:80", "203.0.113.4:80"] } })).rejects.toMatchObject({
      statusCode: 422,
      code: "not_enough_proxies",
      fields: { lines: 4, profiles: 5 },
    });
    const bad = refused({ proxy: { mode: "roundRobin", lines: ["203.0.113.1:80", "", "baduser:badpass@not a host"] } });
    await expect(bad).rejects.toMatchObject({ statusCode: 422, code: "invalid_proxy_line", fields: { line: 3 } });
    await expect(bad).rejects.not.toHaveProperty("message", expect.stringContaining("badpass"));
    await expect(refused({ proxy: { mode: "provider", provider: "iproyal", country: "USA" } })).rejects.toMatchObject({ code: "invalid_params" });
    expect(await core.api.listProfiles()).toEqual([]);
    expect(await core.api.listGroups()).toEqual([]);
  });

  it("gives every profile its own provider source", async () => {
    const plan = await planCreateMany(core.deps(), { count: 2, namePattern: "L {n}", proxy: { mode: "provider", provider: "iproyal", country: "US", lifetimeMinutes: 30 } });
    expect(plan.storedParams.proxy).toEqual({ mode: "provider", provider: "iproyal", country: "US", lifetimeMinutes: 30 });
    await runItems(plan);
    const ids = (await Promise.all((await core.api.listProfiles()).map((profile) => core.ctx.profiles.get(profile.id)))).map((profile) => profile!.proxyId);
    expect(new Set(ids).size).toBe(2);
    expect(core.ctx.proxyStore.record(ids[0]!)!.source).toBe("provider");
  });
});
