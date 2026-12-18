// The plan service of profile-warmup spec 2.14 (R2, R6, D11, D13): check,
// all-or-nothing create, pause, resume, stop, the tile summary and removal.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ToolDispatcher } from "@antidetect/mcp";
import { HttpError } from "../../src/errors.ts";
import type { ProxyLeaseService } from "../../src/proxyLeases.ts";
import type { SessionManager } from "../../src/sessionManager.ts";
import { WarmupScheduler } from "../../src/warmup/scheduler.ts";
import { createWarmupService } from "../../src/warmup/warmupService.ts";
import { outcome, PNG, WarmupHarness } from "./support/warmupHarness.ts";
import { WarmupWorld } from "./support/warmupWorld.ts";

async function refusal(promise: Promise<unknown>): Promise<HttpError> {
  const error: unknown = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  if (!(error instanceof HttpError)) throw new Error(`expected an HttpError, got ${String(error)}`);
  return error;
}

describe("warm-up plan service", () => {
  let world: WarmupWorld;
  let h: WarmupHarness;

  beforeEach(async () => {
    world = await WarmupWorld.create();
    h = new WarmupHarness(world);
  });

  afterEach(async () => {
    await world.close();
  });

  it("R2: check returns one verdict per profile with the locale and exit countries", async () => {
    const de = await world.addProfile();
    const us = await world.addProfile({ locale: "de-DE" });
    world.exitCountries.set(us, "US");
    const { profiles } = await h.service.check({ profileIds: [de, us] });
    expect(profiles).toEqual([
      { profileId: de, ok: true, localeCountry: "DE", exitCountry: "DE" },
      expect.objectContaining({ profileId: us, ok: false, code: "geo_mismatch", localeCountry: "DE", exitCountry: "US" }),
    ]);
  });

  it("R2: create is all or nothing with 422 profiles_refused and the verdicts", async () => {
    const de = await world.addProfile();
    const bare = await world.addProfile({ proxy: "none" });
    const error = await refusal(h.service.create({ profileIds: [de, bare] }));
    expect(error.statusCode).toBe(422);
    expect(error.code).toBe("profiles_refused");
    const verdicts = error.fields.profiles as Array<{ profileId: string; code?: string }>;
    expect(verdicts.map((verdict) => [verdict.profileId, verdict.code])).toEqual([
      [de, undefined],
      [bare, "no_proxy"],
    ]);
    expect(h.service.list()).toEqual([]);
    expect(h.sessionStore.forProfile(de)).toEqual([]);
  });

  it("refuses a field out of range with 422 invalid_plan naming the field", async () => {
    const de = await world.addProfile();
    const error = await refusal(h.service.create({ profileIds: [de], minutesPerDay: 500 }));
    expect(error).toMatchObject({ statusCode: 422, code: "invalid_plan", fields: { field: "minutesPerDay" } });
  });

  it("creates a plan with one session per profile per day and the defaults", async () => {
    const a = await world.addProfile();
    const b = await world.addProfile();
    const plan = await h.service.create({ profileIds: [a, b] });
    expect(plan).toMatchObject({ state: "active", profileIds: [a, b], settings: { minutesPerDay: 20, days: 5, display: "hidden" } });
    expect(plan.progress.map((row) => [row.profileId, row.done, row.total])).toEqual([
      [a, 0, 5],
      [b, 0, 5],
    ]);
    expect(h.service.get(plan.id).sessions).toHaveLength(10);
    expect(await refusal(h.service.create({ profileIds: [a] }))).toMatchObject({ code: "profiles_refused" });
  });

  it("answers 404 for an unknown plan, event screenshot or profile of the plan", async () => {
    const id = await world.addProfile();
    const { planId } = await h.plan([id]);
    expect((await refusal(Promise.resolve().then(() => h.service.get("nope")))).statusCode).toBe(404);
    expect((await refusal(Promise.resolve().then(() => h.service.screenshot("1")))).statusCode).toBe(404);
    expect((await refusal(Promise.resolve().then(() => h.service.pause(planId, "other")))).statusCode).toBe(404);
  });

  it("pauses and resumes one profile or the whole plan", async () => {
    const a = await world.addProfile();
    const b = await world.addProfile();
    const { planId } = await h.plan([a, b]);
    const states = (profileId: string) => h.sessionStore.forPlan(planId).filter((row) => row.profileId === profileId).map((row) => row.state);

    h.service.pause(planId, a);
    expect(states(a)).toEqual(["paused", "paused", "paused"]);
    expect(states(b)).toEqual(["due", "due", "due"]);
    expect(h.service.summaryFor(a)?.state).toBe("paused");
    expect(h.service.summaryFor(b)?.state).toBe("scheduled");

    h.service.pause(planId);
    expect(states(b)).toEqual(["paused", "paused", "paused"]);
    h.service.resume(planId, a);
    expect(states(a)).toEqual(["due", "due", "due"]);
    h.service.resume(planId);
    expect(states(b)).toEqual(["due", "due", "due"]);
  });

  it("stops one profile, then the plan becomes stopped when every profile is final", async () => {
    const a = await world.addProfile();
    const b = await world.addProfile();
    const { planId } = await h.plan([a, b]);
    const one = await h.service.stop(planId, a);
    expect(one.state).toBe("active");
    expect(one.sessions.filter((row) => row.profileId === a).every((row) => row.state === "stopped" && row.stopReason === "stopped_by_user")).toBe(true);
    expect(one.sessions.filter((row) => row.profileId === b).every((row) => row.state === "due")).toBe(true);

    const all = await h.service.stop(planId);
    expect(all.state).toBe("stopped");
    expect(h.service.summaryFor(b)).toBeNull();
  });

  it("stop ends a running session with stopped_by_user", async () => {
    const id = await world.addProfile();
    const { planId, sessions } = await h.plan([id]);
    let started: () => void = () => undefined;
    const browsing = new Promise<void>((resolve) => {
      started = resolve;
    });
    h.browse = (input) =>
      new Promise((resolve) => {
        started();
        input.signal.addEventListener("abort", () => resolve(outcome({ end: "stopped", reason: "stopped_by_user" })), { once: true });
      });
    const run = h.run(sessions[0]!);
    await browsing;
    expect(h.service.summaryFor(id)?.state).toBe("running");
    const plan = await h.service.stop(planId);
    await run;
    expect(plan.state).toBe("stopped");
    expect(h.row(sessions[0]!.id)).toMatchObject({ state: "stopped", stopReason: "stopped_by_user", pages: 2 });
    expect(h.fakeSessions.stops).toEqual([id]);
  });

  it("D11: the plan moves new to warming at the first session and warming to active at the last done", async () => {
    const id = await world.addProfile();
    const { planId, sessions } = await h.plan([id]);
    await h.run(sessions[0]!);
    expect((await world.profiles.get(id))?.status).toBe("warming");
    expect(h.service.summaryFor(id)).toMatchObject({ planId, state: "scheduled", done: 1, total: 3, nextAt: sessions[1]!.dueAt });
    await h.run(sessions[1]!);
    await h.run(sessions[2]!);
    expect((await world.profiles.get(id))?.status).toBe("active");
    expect(h.service.get(planId).state).toBe("done");
    expect(h.service.summaryFor(id)).toMatchObject({ state: "done", done: 3, total: 3, nextAt: null });
  });

  // The tick of one core over the stores of the harness; it starts no session.
  function tick(): Promise<void> {
    const scheduler = new WarmupScheduler({
      sessions: h.sessionStore,
      plans: h.plans,
      events: h.events,
      clock: h.clock,
      owner: "core-a",
      concurrency: () => 0,
      isProfileBusy: () => false,
      runSession: async () => undefined,
    });
    return scheduler.tick();
  }

  it("R1: a plan whose last session is missed becomes done, and the profile stays warming", async () => {
    const id = await world.addProfile();
    const { planId, sessions } = await h.plan([id]);
    await h.run(sessions[0]!);
    await h.run(sessions[1]!);
    h.clock.advance(Date.parse(sessions[2]!.windowEndAt) - h.clock.now().getTime() - 1);
    await tick();
    expect(h.service.get(planId)).toMatchObject({ state: "active" });
    expect(h.plans.activePlanIdForProfile(id)).toBe(planId);

    h.clock.advance(1);
    await tick();
    const plan = h.service.get(planId);
    expect(plan.state).toBe("done");
    expect(plan.sessions.map((session) => session.state)).toEqual(["done", "done", "missed"]);
    expect(h.service.list().map((row) => row.state)).toEqual(["done"]);
    expect(h.service.summaryFor(id)).toMatchObject({ planId, state: "done", done: 2, total: 3, nextAt: null });
    expect(h.plans.activePlanIdForProfile(id)).toBeNull();
    expect((await world.profiles.get(id))?.status).toBe("warming");
    await tick();
    expect(h.service.get(planId).state).toBe("done");
  });

  it("R1: a plan with a missed last session stays active while another profile has a session left", async () => {
    const a = await world.addProfile();
    const b = await world.addProfile();
    const { planId, sessions } = await h.plan([a, b], { days: 1 });
    const late = sessions.find((session) => session.profileId === b)!;
    world.db.prepare("UPDATE warmup_sessions SET window_end_at = ? WHERE id = ?").run(new Date(h.clock.now().getTime() + 30 * 86_400_000).toISOString(), late.id);
    h.clock.advance(2 * 86_400_000);
    await tick();
    expect(h.service.get(planId).sessions.map((session) => [session.profileId, session.state]).sort()).toEqual([[a, "missed"], [b, "due"]].sort());
    expect(h.service.get(planId).state).toBe("active");
  });

  it("R6: a removed profile ends its running session and its plan rows with stopped_by_user", async () => {
    const id = await world.addProfile();
    const other = await world.addProfile();
    const { planId, sessions } = await h.plan([id, other]);
    const own = sessions.filter((row) => row.profileId === id);
    let started: () => void = () => undefined;
    const browsing = new Promise<void>((resolve) => {
      started = resolve;
    });
    h.browse = (input) =>
      new Promise((resolve) => {
        started();
        input.signal.addEventListener("abort", () => resolve(outcome({ end: "stopped", reason: "stopped_by_user" })), { once: true });
      });
    const run = h.run(own[0]!);
    await browsing;
    await h.service.onProfileRemoved(id);
    await run;
    expect(h.sessionStore.forPlan(planId).filter((row) => row.profileId === id).map((row) => [row.state, row.stopReason])).toEqual([
      ["stopped", "stopped_by_user"],
      ["stopped", "stopped_by_user"],
      ["stopped", "stopped_by_user"],
    ]);
    expect(h.sessionStore.forPlan(planId).filter((row) => row.profileId === other).every((row) => row.state === "due")).toBe(true);
    expect(h.fakeSessions.stops).toEqual([id]);
    expect(h.service.get(planId).state).toBe("active");
  });

  it("pages the events of one profile and serves a stop screenshot", async () => {
    const id = await world.addProfile();
    const { planId, sessions } = await h.plan([id]);
    h.browse = async (input) => {
      input.record({ kind: "navigate", url: "https://news.de.example/a?q=secret" });
      input.record({ kind: "stop", detail: "captcha", screenshot: PNG });
      return outcome({ end: "stopped", reason: "captcha" });
    };
    await h.run(sessions[0]!);
    const page = h.service.events(planId, { profileId: id, limit: 2 });
    expect(page.events.map((event) => event.kind)).toEqual(["session_start", "navigate"]);
    expect(page.events[1]).toMatchObject({ host: "news.de.example", path: "/a" });
    const rest = h.service.events(planId, { profileId: id, after: page.cursor ?? undefined });
    const stop = rest.events.find((event) => event.kind === "stop");
    expect(h.service.screenshot(stop!.id).equals(PNG)).toBe(true);
    expect((await refusal(Promise.resolve().then(() => h.service.events(planId, { limit: 0 })))).statusCode).toBe(400);
  });

  it("the composed service checks a profile against the built-in lists and starts and stops its tick", async () => {
    const id = await world.addProfile();
    const nl = await world.addProfile({ locale: "nl-NL" });
    const gates = world.gateDeps();
    const service = createWarmupService({
      db: world.db,
      profiles: world.profiles,
      profileOptions: world.profileOptions,
      deviceDb: world.deviceDb,
      sessions: h.fakeSessions as unknown as SessionManager,
      tools: h.dispatcher as unknown as ToolDispatcher,
      proxyStore: world.proxyStore,
      proxyLeases: gates.proxyLeases as ProxyLeaseService,
      checkProfileProxy: gates.checkProfileProxy,
      selfTest: world.selfTest,
      hiddenDisplayGap: () => null,
      concurrency: () => 0,
      clock: h.clock,
      owner: "core-test",
    });
    const { profiles } = await service.plans.check({ profileIds: [id, nl], siteListIds: ["builtin:global"] });
    expect(profiles.map((verdict) => verdict.ok)).toEqual([true, true]);
    expect((await service.plans.check({ profileIds: [id], siteListIds: ["user-gone"] })).profiles[0]).toMatchObject({ code: "no_site_list" });
    expect(service.siteLists.forCountry("DE").length).toBeGreaterThan(0);
    service.start();
    await service.stop();
  });
});
