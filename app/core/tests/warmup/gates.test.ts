// The gates of profile-warmup spec 2.8 over real stores and a stubbed proxy
// check (D5, D9, D12, R2).

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { WARMUP_PLAN_DEFAULTS, type WarmupPlanSettings } from "@antidetect/contracts";
import { checkGates, leaseExitVerdict, type GatePlan } from "../../src/warmup/gates.ts";
import { readProfileContext } from "../../src/warmup/profileContext.ts";
import { WarmupWorld } from "./support/warmupWorld.ts";

function plan(patch: Partial<WarmupPlanSettings> = {}): GatePlan {
  return { settings: { ...WARMUP_PLAN_DEFAULTS, ...patch } };
}

describe("warm-up gates", () => {
  let world: WarmupWorld;

  beforeEach(async () => {
    world = await WarmupWorld.create();
  });

  afterEach(async () => {
    await world.close();
  });

  it("passes a German profile with a German exit and reports both countries", async () => {
    const id = await world.addProfile();
    const verdict = await checkGates(world.gateDeps(), id, plan(), "create");
    expect(verdict).toEqual({ profileId: id, ok: true, localeCountry: "DE", exitCountry: "DE" });
  });

  it("D5: an exit, a locale and a list country that differ give geo_mismatch", async () => {
    const id = await world.addProfile();
    world.exitCountries.set(id, "US");
    const verdict = await checkGates(world.gateDeps(), id, plan(), "session");
    expect(verdict).toMatchObject({ ok: false, code: "geo_mismatch", localeCountry: "DE", exitCountry: "US" });

    world.exitCountries.set(id, "DE");
    const foreignList = await checkGates(world.gateDeps(), id, plan({ siteListIds: ["builtin:FR"] }), "create");
    expect(foreignList).toMatchObject({ ok: false, code: "geo_mismatch" });
    expect(foreignList.message).toContain("builtin:FR");
  });

  it("exempts the global list from geography", async () => {
    const id = await world.addProfile();
    const verdict = await checkGates(world.gateDeps(), id, plan({ siteListIds: ["builtin:global"] }), "create");
    expect(verdict.ok).toBe(true);
  });

  it("refuses a profile with no proxy and a TOR profile", async () => {
    const bare = await world.addProfile({ proxy: "none" });
    const tor = await world.addProfile({ tor: true });
    expect(await checkGates(world.gateDeps(), bare, plan(), "create")).toMatchObject({ ok: false, code: "no_proxy" });
    expect(await checkGates(world.gateDeps(), tor, plan(), "create")).toMatchObject({ ok: false, code: "tor_unsupported" });
    expect(world.checkCalls).toEqual([]);
  });

  it("refuses a locale country with no list, and an unknown list id", async () => {
    const id = await world.addProfile({ locale: "nl-NL" });
    expect(await checkGates(world.gateDeps(), id, plan(), "create")).toMatchObject({ ok: false, code: "no_site_list", localeCountry: "NL" });
    const de = await world.addProfile();
    expect(await checkGates(world.gateDeps(), de, plan({ siteListIds: ["user-gone"] }), "create")).toMatchObject({ ok: false, code: "no_site_list" });
  });

  it("D9: a hidden plan on a host without hidden support gets display_unavailable, a visible plan passes", async () => {
    const id = await world.addProfile();
    world.displayGap = "kwin_wayland is not installed";
    expect(await checkGates(world.gateDeps(), id, plan(), "create")).toMatchObject({
      ok: false,
      code: "display_unavailable",
      message: "kwin_wayland is not installed",
    });
    expect((await checkGates(world.gateDeps(), id, plan({ display: "visible" }), "create")).ok).toBe(true);
  });

  it("D12: a failed self-test refuses the profile at creation only", async () => {
    const id = await world.addProfile();
    world.failSelfTest(id);
    expect(await checkGates(world.gateDeps(), id, plan(), "create")).toMatchObject({ ok: false, code: "self_test_failed" });
    expect((await checkGates(world.gateDeps(), id, plan(), "session")).ok).toBe(true);
  });

  it("runs a self-test when none exists", async () => {
    const id = await world.addProfile();
    expect(world.selfTest.latest(id)).toBeNull();
    expect((await checkGates(world.gateDeps(), id, plan(), "create")).ok).toBe(true);
    expect(world.selfTest.latest(id)?.sites[0]?.verdict).toBe("pass");
  });

  it("refuses a profile of another active plan with already_warming", async () => {
    const id = await world.addProfile();
    world.activePlans.set(id, "plan-1");
    expect(await checkGates(world.gateDeps(), id, plan(), "create")).toMatchObject({ ok: false, code: "already_warming" });
  });

  it("a provider proxy with no stored lease passes /check with a null exit, and a stored lease country is compared", async () => {
    const id = await world.addProfile({ proxy: "provider" });
    expect(await checkGates(world.gateDeps(), id, plan(), "create")).toMatchObject({ ok: true, exitCountry: null });
    world.leaseCountries.set(id, "FR");
    expect(await checkGates(world.gateDeps(), id, plan(), "create")).toMatchObject({ ok: false, code: "geo_mismatch", exitCountry: "FR" });
    expect(world.checkCalls).toEqual([]);
  });

  it("the session gate of a provider proxy compares the new lease country after the launch", async () => {
    const id = await world.addProfile({ proxy: "provider" });
    world.leaseCountries.set(id, "FR");
    expect((await checkGates(world.gateDeps(), id, plan(), "session")).ok).toBe(true);
    const ctx = await readProfileContext(world.gateDeps(), id);
    expect(leaseExitVerdict(ctx, "FR")).toMatchObject({ ok: false, code: "geo_mismatch" });
    expect(leaseExitVerdict(ctx, "DE").ok).toBe(true);
  });

  it("a failed static proxy check gives proxy_failed", async () => {
    const id = await world.addProfile();
    const deps = world.gateDeps();
    deps.checkProfileProxy = async () => {
      throw new Error("connect ECONNREFUSED");
    };
    expect(await checkGates(deps, id, plan(), "create")).toMatchObject({ ok: false, code: "proxy_failed" });
  });

  it("reads the time zone in spec D41 order", async () => {
    const id = await world.addProfile();
    expect((await readProfileContext(world.gateDeps(), id)).timeZone).toBe("Europe/Berlin");
    await world.profiles.update(id, { timezoneOverride: "Asia/Tokyo" });
    const ctx = await readProfileContext(world.gateDeps(), id);
    expect(ctx).toMatchObject({ timeZone: "Asia/Tokyo", language: "de", localeCountry: "DE", touch: false });
  });
});
