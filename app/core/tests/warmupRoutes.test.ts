// The warm-up routes of profile-warmup spec 2.14 (R1), the gate verdicts and the
// all-or-nothing create (R2), the display gate (D9), the profile summary field
// (R5) and the warmupConcurrency setting. Requests go through fastify inject on a
// second HTTP app over the context of a running core with the fake engine.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import type { ProfileWarmupSummary, WarmupPlan, WarmupPlanDetail, WarmupSiteList, WarmupSiteListSummary, WarmupVerdict } from "@antidetect/contracts";
import type { EngineHost } from "@antidetect/engine-host";
import { buildHttpApi, CoreApi } from "../src/index.ts";
import { createFakeClock, type FakeClock } from "../src/warmup/clock.ts";
import { WarmupEventStore } from "../src/warmup/eventStore.ts";
import { WarmupLoginWallStore } from "../src/warmup/loginWallStore.ts";
import {
  createWarmupProfile,
  reachableExit,
  startCoreHarness,
  tickWarmup,
  waitFor,
  type CoreHarness,
} from "./support/coreHarness.ts";

// 04:00 in Berlin: a plan with startNow false has no session due yet.
const START = new Date("2026-11-23T03:00:00.000Z");
const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");

interface Reply<T> {
  status: number;
  body: T;
}

describe("warm-up routes", () => {
  let dir: string;
  let core: CoreHarness;
  let app: FastifyInstance;
  let exits: Map<string, string | null>;
  let clock: FakeClock;
  let displayGap: string | null;
  let launchScreens: Array<"hidden" | "visible">;

  function recordingHost(host: EngineHost): EngineHost {
    return {
      launch: (options) => {
        launchScreens.push(options.display ? "hidden" : "visible");
        return host.launch(options);
      },
    };
  }

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-warmup-routes-"));
    exits = new Map();
    displayGap = null;
    launchScreens = [];
    clock = createFakeClock(START);
    core = await startCoreHarness(dir, undefined, {
      wrapEngineHost: recordingHost,
      warmup: {
        clock,
        checkProfileProxy: async (profileId) => reachableExit(exits.has(profileId) ? exits.get(profileId)! : "DE"),
        hiddenDisplayGap: () => displayGap,
      },
    });
    app = buildHttpApi(new CoreApi(core.context));
  });

  afterEach(async () => {
    await app.close();
    await core.service.stop();
    await rm(dir, { recursive: true, force: true });
  });

  async function call<T>(method: "GET" | "POST" | "PUT" | "DELETE" | "PATCH", url: string, payload?: unknown): Promise<Reply<T>> {
    const res = await app.inject({ method, url, ...(payload === undefined ? {} : { payload: payload as object }) });
    return { status: res.statusCode, body: (res.body === "" ? undefined : res.json()) as T };
  }

  function profile(setup: Parameters<typeof createWarmupProfile>[1] = {}): Promise<string> {
    return createWarmupProfile(core.base, setup);
  }

  function failSelfTest(profileId: string): void {
    core.db
      .prepare(
        `INSERT INTO self_test_results (id, profile_id, run_at, site, verdict, trust_score, detail_json)
         VALUES (?, ?, ?, 'local:config-consistency', 'fail', 0, ?)`,
      )
      .run(`selftest-${profileId}`, profileId, new Date().toISOString(), JSON.stringify({ failingSignal: "screen.width" }));
  }

  const userList = { name: "Mine", country: "DE", sites: [{ url: "https://news.example.de/", theme: "news" }], searchTerms: ["wetter"] };

  it("R1: site lists list, read, create, update and delete with their codes", async () => {
    const lists = await call<WarmupSiteListSummary[]>("GET", "/api/warmup/site-lists");
    expect(lists.status).toBe(200);
    const builtin = lists.body.find((list) => list.id === "builtin:DE");
    expect(builtin).toMatchObject({ id: "builtin:DE", country: "DE", builtIn: true });
    expect(Object.keys(builtin!).sort()).toEqual(["builtIn", "checkedAt", "country", "id", "loginWalls", "name", "siteCount", "themes", "videoThemes"]);
    expect(builtin!.siteCount).toBeGreaterThanOrEqual(20);
    expect(lists.body.find((list) => list.id === "builtin:global")!.videoThemes).toEqual(["video"]);
    expect(lists.body.find((list) => list.id === "builtin:US")!.videoThemes).toEqual([]);

    const one = await call<WarmupSiteList>("GET", "/api/warmup/site-lists/builtin:DE");
    expect(one.status).toBe(200);
    expect(one.body.sites.length).toBe(builtin!.siteCount);
    expect(one.body.searchTerms.length).toBeGreaterThanOrEqual(10);
    expect((await call("GET", "/api/warmup/site-lists/user:none")).status).toBe(404);

    const bad = await call<{ code: string; field: string; message: string }>("POST", "/api/warmup/site-lists", { ...userList, sites: [{ url: "ftp://x", theme: "news" }] });
    expect(bad.status).toBe(422);
    expect(bad.body.code).toBe("invalid_site_list");
    expect(bad.body.field).toEqual(expect.any(String));

    const created = await call<WarmupSiteList>("POST", "/api/warmup/site-lists", userList);
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ name: "Mine", country: "DE", builtIn: false });

    const renamed = await call<WarmupSiteList>("PUT", `/api/warmup/site-lists/${created.body.id}`, { ...userList, name: "Renamed" });
    expect(renamed.status).toBe(200);
    expect(renamed.body.name).toBe("Renamed");
    expect((await call<{ code: string }>("PUT", "/api/warmup/site-lists/builtin:DE", userList)).body.code).toBe("read_only");
    expect((await call("PUT", "/api/warmup/site-lists/builtin:DE", userList)).status).toBe(409);

    const builtinDelete = await call<{ code: string }>("DELETE", "/api/warmup/site-lists/builtin:DE");
    expect(builtinDelete).toMatchObject({ status: 409, body: { code: "read_only" } });

    const id = await profile();
    const plan = await call<WarmupPlan>("POST", "/api/warmup/plans", { profileIds: [id], siteListIds: [created.body.id], startNow: false });
    expect(plan.status).toBe(201);
    expect(await call<{ code: string }>("DELETE", `/api/warmup/site-lists/${created.body.id}`)).toMatchObject({ status: 409, body: { code: "in_use" } });
    await call("POST", `/api/warmup/plans/${plan.body.id}/stop`, {});
    expect((await call("DELETE", `/api/warmup/site-lists/${created.body.id}`)).status).toBe(204);
    expect((await call("GET", `/api/warmup/site-lists/${created.body.id}`)).status).toBe(404);
  });

  it("M1: the site list answer names an entry with a login wall on three sessions in a row", async () => {
    const created = await call<WarmupSiteList>("POST", "/api/warmup/site-lists", userList);
    const loginWalls = new WarmupLoginWallStore(core.db);
    for (let session = 0; session < 3; session += 1) loginWalls.recordSession({ walled: ["news.example.de"], clear: [] }, START.toISOString());
    const lists = await call<WarmupSiteListSummary[]>("GET", "/api/warmup/site-lists");
    expect(lists.body.find((list) => list.id === created.body.id)?.loginWalls).toEqual([{ url: "https://news.example.de/", sessions: 3 }]);
    expect(lists.body.find((list) => list.id === "builtin:DE")?.loginWalls).toEqual([]);
  });

  it("R2: /check gives one verdict per profile with the locale and exit countries", async () => {
    const good = await profile({ name: "good" });
    const abroad = await profile({ name: "abroad" });
    exits.set(abroad, "FR");
    const bare = await profile({ name: "bare", proxy: false });
    const broken = await profile({ name: "broken" });
    failSelfTest(broken);

    const reply = await call<{ profiles: WarmupVerdict[] }>("POST", "/api/warmup/check", { profileIds: [good, abroad, bare, broken] });
    expect(reply.status).toBe(200);
    const [okVerdict, abroadVerdict, bareVerdict, brokenVerdict] = reply.body.profiles;
    expect(okVerdict).toMatchObject({ profileId: good, ok: true, localeCountry: "DE", exitCountry: "DE" });
    expect(abroadVerdict).toMatchObject({ profileId: abroad, ok: false, code: "geo_mismatch", localeCountry: "DE", exitCountry: "FR" });
    expect(abroadVerdict!.message).toEqual(expect.any(String));
    expect(bareVerdict).toMatchObject({ profileId: bare, ok: false, code: "no_proxy" });
    expect(brokenVerdict).toMatchObject({ profileId: broken, ok: false, code: "self_test_failed" });
  });

  it("R2: create is all or nothing with 422 profiles_refused, and a bad field is 422 invalid_plan", async () => {
    const good = await profile({ name: "good" });
    const abroad = await profile({ name: "abroad" });
    exits.set(abroad, "US");

    const refused = await call<{ code: string; profiles: WarmupVerdict[] }>("POST", "/api/warmup/plans", { profileIds: [good, abroad] });
    expect(refused.status).toBe(422);
    expect(refused.body.code).toBe("profiles_refused");
    expect(refused.body.profiles.map((verdict) => [verdict.profileId, verdict.ok, verdict.code])).toEqual([
      [good, true, undefined],
      [abroad, false, "geo_mismatch"],
    ]);
    expect((await call<WarmupPlan[]>("GET", "/api/warmup/plans")).body).toEqual([]);

    for (const [body, field] of [
      [{ profileIds: [good], days: 31 }, "days"],
      [{ profileIds: [good], minutesPerDay: 4 }, "minutesPerDay"],
      [{ profileIds: [] }, "profileIds"],
      [{ profileIds: [good], display: "headless" }, "display"],
    ] as const) {
      const invalid = await call<{ code: string; field: string }>("POST", "/api/warmup/plans", body);
      expect(invalid.status).toBe(422);
      expect(invalid.body).toMatchObject({ code: "invalid_plan", field });
    }
  });

  it("R1: plans create, list, read, pause, resume and stop; events page and screenshot", async () => {
    const first = await profile({ name: "first" });
    const second = await profile({ name: "second" });
    const created = await call<WarmupPlan>("POST", "/api/warmup/plans", { profileIds: [first, second], days: 3, startNow: false });
    expect(created.status).toBe(201);
    expect(created.body.settings).toMatchObject({ minutesPerDay: 20, days: 3, display: "hidden", cookieBanners: "mixed", search: true, video: false, global: true });
    expect(created.body.profileIds).toEqual([first, second]);

    const list = await call<WarmupPlan[]>("GET", "/api/warmup/plans");
    expect(list.body.map((plan) => plan.id)).toEqual([created.body.id]);
    const detail = await call<WarmupPlanDetail>("GET", `/api/warmup/plans/${created.body.id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.sessions).toHaveLength(6);
    expect(detail.body.progress.find((row) => row.profileId === first)).toMatchObject({ done: 0, total: 3, minutes: 0, distinctHosts: 0 });
    expect((await call("GET", "/api/warmup/plans/plan-none")).status).toBe(404);

    const paused = await call<WarmupPlanDetail>("POST", `/api/warmup/plans/${created.body.id}/pause`, { profileId: first });
    expect(paused.status).toBe(200);
    expect(paused.body.sessions.filter((session) => session.profileId === first).every((session) => session.state === "paused")).toBe(true);
    expect(paused.body.sessions.filter((session) => session.profileId === second).every((session) => session.state === "due")).toBe(true);
    const resumed = await call<WarmupPlanDetail>("POST", `/api/warmup/plans/${created.body.id}/resume`, { profileId: first });
    expect(resumed.body.sessions.every((session) => session.state === "due")).toBe(true);
    expect((await call("POST", `/api/warmup/plans/${created.body.id}/pause`, { profileId: 7 })).status).toBe(422);

    const session = detail.body.sessions[0]!;
    const events = new WarmupEventStore(core.db);
    events.append({ planId: created.body.id, sessionId: session.id, profileId: session.profileId, kind: "session_start", at: START.toISOString() });
    events.append({
      planId: created.body.id,
      sessionId: session.id,
      profileId: session.profileId,
      kind: "stop",
      url: "https://news.example.de/a?q=secret",
      detail: "captcha",
      screenshot: PNG,
      at: START.toISOString(),
    });
    const page = await call<{ events: Array<{ id: string; kind: string; path: string | null; hasScreenshot: boolean }>; cursor: string | null }>(
      "GET",
      `/api/warmup/plans/${created.body.id}/events?profileId=${session.profileId}&limit=1`,
    );
    expect(page.status).toBe(200);
    expect(page.body.events.map((event) => event.kind)).toEqual(["session_start"]);
    const rest = await call<{ events: Array<{ id: string; kind: string; path: string | null; hasScreenshot: boolean }> }>(
      "GET",
      `/api/warmup/plans/${created.body.id}/events?after=${page.body.cursor}`,
    );
    const stop = rest.body.events.find((event) => event.kind === "stop")!;
    expect(stop).toMatchObject({ path: "/a", hasScreenshot: true });

    const png = await app.inject({ method: "GET", url: `/api/warmup/events/${stop.id}/screenshot` });
    expect(png.statusCode).toBe(200);
    expect(png.headers["content-type"]).toBe("image/png");
    expect(png.rawPayload.equals(PNG)).toBe(true);
    const startEvent = page.body.events[0]!;
    expect((await call("GET", `/api/warmup/events/${startEvent.id}/screenshot`)).status).toBe(404);

    const stopped = await call<WarmupPlanDetail>("POST", `/api/warmup/plans/${created.body.id}/stop`);
    expect(stopped.status).toBe(200);
    expect(stopped.body.state).toBe("stopped");
    expect(stopped.body.sessions.every((row) => row.state === "stopped" && row.stopReason === "stopped_by_user")).toBe(true);
  });

  it("R1: a plan whose last session is missed reads done, and its user site list can be deleted", async () => {
    const id = await profile();
    const list = await call<WarmupSiteList>("POST", "/api/warmup/site-lists", userList);
    const created = await call<WarmupPlan>("POST", "/api/warmup/plans", { profileIds: [id], siteListIds: [list.body.id], days: 2, startNow: false });
    expect(created.status).toBe(201);
    const detail = await call<WarmupPlanDetail>("GET", `/api/warmup/plans/${created.body.id}`);
    const lastWindowEnd = Math.max(...detail.body.sessions.map((session) => Date.parse(session.windowEndAt)));

    // The laptop sleeps through every window: no tick runs until the last one ended.
    clock.advance(lastWindowEnd - START.getTime());
    await tickWarmup(core);

    const after = await call<WarmupPlanDetail>("GET", `/api/warmup/plans/${created.body.id}`);
    expect(after.body.state).toBe("done");
    expect(after.body.sessions.map((session) => session.state)).toEqual(["missed", "missed"]);
    expect((await call<WarmupPlan[]>("GET", "/api/warmup/plans")).body.map((plan) => plan.state)).toEqual(["done"]);
    const summary = (await call<{ warmup: ProfileWarmupSummary | null; status: string }>("GET", `/api/profiles/${id}`)).body;
    expect(summary.warmup).toMatchObject({ planId: created.body.id, state: "done", done: 0, total: 2, nextAt: null });
    expect(summary.status).toBe("new");
    expect((await call("DELETE", `/api/warmup/site-lists/${list.body.id}`)).status).toBe(204);
    expect((await call<{ profiles: WarmupVerdict[] }>("POST", "/api/warmup/check", { profileIds: [id] })).body.profiles[0]!.ok).toBe(true);
  });

  it("D9: a hidden plan on a host without hidden support is display_unavailable; visible passes", async () => {
    displayGap = "a hidden display is not available: no kwin_wayland on PATH";
    const id = await profile();
    const check = await call<{ profiles: WarmupVerdict[] }>("POST", "/api/warmup/check", { profileIds: [id] });
    expect(check.body.profiles[0]).toMatchObject({ ok: false, code: "display_unavailable", message: displayGap });
    const refused = await call<{ code: string; profiles: WarmupVerdict[] }>("POST", "/api/warmup/plans", { profileIds: [id], startNow: false });
    expect(refused.status).toBe(422);
    expect(refused.body.profiles[0]!.code).toBe("display_unavailable");
    const visible = await call<WarmupPlan>("POST", "/api/warmup/plans", { profileIds: [id], startNow: false, display: "visible" });
    expect(visible.status).toBe(201);
    expect(visible.body.settings.display).toBe("visible");
  });

  it("D9: a plan with no display runs its session hidden", async () => {
    const id = await profile();
    const plan = await call<WarmupPlan>("POST", "/api/warmup/plans", { profileIds: [id], days: 1 });
    expect(plan.body.settings.display).toBe("hidden");
    await tickWarmup(core);
    await waitFor(() => core.sessions.get(id) !== undefined, "the warm-up session launch", 30_000);
    expect(core.sessions.get(id)!.display).toBe("hidden");
    expect(launchScreens).toEqual(["hidden"]);
    await call("POST", `/api/warmup/plans/${plan.body.id}/stop`, {});
    await waitFor(() => core.sessions.get(id) === undefined, "the warm-up session stop", 30_000);
  }, 60_000);

  it("R5: GET /api/profiles carries warmup with state, done, total and nextAt", async () => {
    const warm = await profile({ name: "warm" });
    const cold = await profile({ name: "cold" });
    const plan = await call<WarmupPlan>("POST", "/api/warmup/plans", { profileIds: [warm], days: 2, startNow: false });
    const detail = await call<WarmupPlanDetail>("GET", `/api/warmup/plans/${plan.body.id}`);
    const firstDue = detail.body.sessions.map((session) => session.dueAt).sort()[0];

    const profiles = await call<Array<{ id: string; warmup: ProfileWarmupSummary | null }>>("GET", "/api/profiles");
    expect(profiles.body.find((row) => row.id === warm)!.warmup).toEqual({ planId: plan.body.id, state: "scheduled", done: 0, total: 2, nextAt: firstDue });
    expect(profiles.body.find((row) => row.id === cold)!.warmup).toBeNull();
    expect((await call<{ warmup: ProfileWarmupSummary | null }>("GET", `/api/profiles/${warm}`)).body.warmup).toMatchObject({ planId: plan.body.id, total: 2 });

    await call("POST", `/api/warmup/plans/${plan.body.id}/pause`, {});
    const paused = await call<Array<{ id: string; warmup: ProfileWarmupSummary | null }>>("GET", "/api/profiles");
    expect(paused.body.find((row) => row.id === warm)!.warmup!.state).toBe("paused");
  });

  it("settings: warmupConcurrency defaults to 2 and refuses a value outside 1 to 4", async () => {
    expect((await call<{ warmupConcurrency: number }>("GET", "/api/settings")).body.warmupConcurrency).toBe(2);
    for (const value of [0, 5, 2.5, "3"]) {
      const refused = await call<{ code: string; setting: string }>("PATCH", "/api/settings", { warmupConcurrency: value });
      expect(refused.status).toBe(422);
      expect(refused.body).toMatchObject({ code: "invalid_setting", setting: "warmupConcurrency" });
    }
    const set = await call<{ warmupConcurrency: number }>("PATCH", "/api/settings", { warmupConcurrency: 4 });
    expect(set).toMatchObject({ status: 200, body: { warmupConcurrency: 4 } });
  });
});
