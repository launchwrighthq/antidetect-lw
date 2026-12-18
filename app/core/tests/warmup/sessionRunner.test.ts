// The session runner of profile-warmup spec 2.2 with a fake SessionManager and
// a fake ToolDispatcher (D1, D5, D8, D13).

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { HttpError } from "../../src/errors.ts";
import { outcome, WarmupHarness } from "./support/warmupHarness.ts";
import { WarmupWorld } from "./support/warmupWorld.ts";

describe("warm-up session runner", () => {
  let world: WarmupWorld;
  let h: WarmupHarness;

  beforeEach(async () => {
    world = await WarmupWorld.create();
    h = new WarmupHarness(world);
  });

  afterEach(async () => {
    await world.close();
  });

  it("D1: launches through SessionManager with the plan display and sends every tool call through the dispatcher", async () => {
    const id = await world.addProfile();
    const { sessions } = await h.plan([id]);
    h.browse = async (input) => {
      await input.tools.navigate("https://news.de.example/");
      await input.tools.scroll(400);
      return outcome();
    };
    await h.run(sessions[0]!);

    expect(h.fakeSessions.launches).toEqual([{ profileId: id, request: { display: "hidden" } }]);
    expect(h.dispatcher.calls.map((call) => call.name)).toEqual(["set_dialog_policy", "navigate", "scroll", "get_cookies"]);
    expect(h.dispatcher.calls[0]?.args).toEqual({ action: "dismiss", profile: id });
    for (const call of h.dispatcher.calls) expect(call.args.profile).toBe(id);
    expect(h.fakeSessions.stops).toEqual([id]);
    expect(h.row(sessions[0]!.id)).toMatchObject({ state: "done", stopReason: null, cookieCount: 3, pages: 2, spentMs: 60_000 });
    const kinds = h.events.page(sessions[0]!.planId).events.map((event) => event.kind);
    expect(kinds[0]).toBe("session_start");
    expect(kinds.at(-1)).toBe("session_end");
  });

  it("M1: writes the login walls of each session to the store", async () => {
    const id = await world.addProfile();
    const { sessions } = await h.plan([id], { days: 3 });
    h.browse = async () => outcome({ loginWalls: { walled: ["www.wall.example"], clear: ["news.de.example"] } });
    for (const session of sessions) await h.run(session);
    expect(h.loginWalls.streaks(3)).toEqual(new Map([["www.wall.example", 3]]));
  });

  it("D1: reads no automation option of the profile", async () => {
    const id = await world.addProfile();
    const { sessions } = await h.plan([id]);
    const real = world.profileOptions.get.bind(world.profileOptions);
    world.profileOptions.get = (profileId: string) =>
      new Proxy(real(profileId), {
        get(target, key, receiver) {
          if (key === "automation") throw new Error("the robot read automation.allowAgents");
          return Reflect.get(target, key, receiver) as unknown;
        },
      });
    await h.run(sessions[0]!);
    expect(h.row(sessions[0]!.id).state).toBe("done");
  });

  it("passes the seed inputs, the lists of the locale country and the plan options to the loop", async () => {
    const id = await world.addProfile();
    const { sessions } = await h.plan([id], { search: false, video: true });
    await h.run(sessions[0]!);
    const input = h.browseInputs[0]!;
    expect(input.lists.map((list) => list.id)).toEqual(["builtin:DE"]);
    expect(input.globalList?.id).toBe("builtin:global");
    expect(input.options).toEqual({ search: false, video: true, cookieBanners: "mixed" });
    expect(input.language).toBe("de");
    expect(input.budgetMs).toBe(sessions[0]!.budgetMs);
    expect(await input.exitMoved()).toBe(false);
  });

  it("D5: an exit in another country starts no engine and ends with geo_mismatch", async () => {
    const id = await world.addProfile();
    const { sessions } = await h.plan([id]);
    world.exitCountries.set(id, "US");
    await h.run(sessions[0]!);
    expect(h.fakeSessions.launches).toEqual([]);
    expect(h.dispatcher.calls).toEqual([]);
    expect(h.row(sessions[0]!.id)).toMatchObject({ state: "stopped", stopReason: "geo_mismatch" });
  });

  it("a provider lease in another country stops the session after the launch and before the first navigation", async () => {
    const id = await world.addProfile({ proxy: "provider" });
    const { sessions } = await h.plan([id]);
    world.leaseCountries.set(id, "FR");
    await h.run(sessions[0]!);
    expect(h.fakeSessions.launches).toHaveLength(1);
    expect(h.dispatcher.calls).toEqual([]);
    expect(h.fakeSessions.stops).toEqual([id]);
    expect(h.row(sessions[0]!.id)).toMatchObject({ state: "stopped", stopReason: "geo_mismatch" });
  });

  it("reports an exit that moves during the session", async () => {
    const id = await world.addProfile({ proxy: "provider" });
    const { sessions } = await h.plan([id]);
    world.leaseCountries.set(id, "DE");
    const moved: boolean[] = [];
    h.browse = async (input) => {
      moved.push(await input.exitMoved());
      world.leaseCountries.set(id, "FR");
      moved.push(await input.exitMoved());
      return outcome({ end: "stopped", reason: "geo_mismatch" });
    };
    await h.run(sessions[0]!);
    expect(moved).toEqual([false, true]);
    expect(h.row(sessions[0]!.id)).toMatchObject({ state: "stopped", stopReason: "geo_mismatch" });
  });

  it("D8: a launch with no working lease ends as proxy_failed and the next day's session stays due", async () => {
    const id = await world.addProfile();
    const { sessions } = await h.plan([id]);
    h.fakeSessions.launchError = new HttpError(502, `profile ${id} got no working proxy lease: timeout`);
    await h.run(sessions[0]!);
    expect(h.row(sessions[0]!.id)).toMatchObject({ state: "failed", stopReason: "proxy_failed" });
    expect(h.row(sessions[1]!.id).state).toBe("due");
    expect(h.fakeSessions.stops).toEqual([]);
  });

  it("D8: a proxy failure in the loop keeps the next day's session due", async () => {
    const id = await world.addProfile();
    const { sessions } = await h.plan([id]);
    h.browse = async () => outcome({ end: "failed", reason: "proxy_failed" });
    await h.run(sessions[0]!);
    expect(h.row(sessions[0]!.id)).toMatchObject({ state: "failed", stopReason: "proxy_failed" });
    expect(h.row(sessions[1]!.id).state).toBe("due");
  });

  it("a launch refused for the hidden display ends with display_unavailable", async () => {
    const id = await world.addProfile();
    const { sessions } = await h.plan([id]);
    h.fakeSessions.launchError = new HttpError(422, "a hidden display is not available", { code: "display_unavailable" });
    await h.run(sessions[0]!);
    expect(h.row(sessions[0]!.id)).toMatchObject({ state: "failed", stopReason: "display_unavailable" });
  });

  it("a captcha stops the engine through SessionManager and pauses the profile's remaining sessions", async () => {
    const id = await world.addProfile();
    const { planId, sessions } = await h.plan([id]);
    h.browse = async (input) => {
      input.record({ kind: "stop", detail: "captcha", screenshot: await input.tools.screenshot() });
      return outcome({ end: "stopped", reason: "captcha" });
    };
    await h.run(sessions[0]!);
    expect(h.fakeSessions.stops).toEqual([id]);
    expect(h.row(sessions[0]!.id)).toMatchObject({ state: "stopped", stopReason: "captcha" });
    expect(sessions.slice(1).map((session) => h.row(session.id).state)).toEqual(["paused", "paused"]);
    const stop = h.events.page(planId).events.find((event) => event.kind === "stop");
    expect(stop?.hasScreenshot).toBe(true);
    expect(h.service.summaryFor(id)?.state).toBe("paused");
  });

  it("D13: endForUser ends the session with stopped_by_user before the engine stops", async () => {
    const id = await world.addProfile();
    const { sessions } = await h.plan([id]);
    let started: () => void = () => undefined;
    const browsing = new Promise<void>((resolve) => {
      started = resolve;
    });
    h.browse = (input) =>
      new Promise((resolve) => {
        started();
        input.signal.addEventListener("abort", () => resolve(outcome({ end: "stopped", reason: "stopped_by_user", pages: 1 })), { once: true });
      });
    const seen: string[] = [];
    h.fakeSessions.onStop = () => {
      const row = h.row(sessions[0]!.id);
      seen.push(`${row.state}:${row.stopReason}`);
    };
    const run = h.run(sessions[0]!);
    await browsing;
    expect(h.service.isWarmupSession(id)).toBe(true);
    await h.service.endForUser(id);
    expect(seen).toEqual(["stopped:stopped_by_user"]);
    expect(h.fakeSessions.stops).toEqual([id]);
    expect(h.service.isWarmupSession(id)).toBe(false);
    await run;
  });

  it("a core shutdown puts the running session back to due, not stopped_by_user", async () => {
    const id = await world.addProfile();
    const { sessions } = await h.plan([id]);
    let started: () => void = () => undefined;
    const browsing = new Promise<void>((resolve) => {
      started = resolve;
    });
    h.browse = (input) =>
      new Promise((resolve) => {
        started();
        input.signal.addEventListener("abort", () => resolve(outcome({ end: "stopped", reason: "stopped_by_user", pages: 2 })), { once: true });
      });
    const run = h.run(sessions[0]!);
    await browsing;
    await h.runner.interruptAll();
    await run;
    expect(h.row(sessions[0]!.id)).toMatchObject({ state: "due", stopReason: null, pages: 2 });
    expect(h.fakeSessions.stops).toEqual([id]);
    const last = h.events.page(sessions[0]!.planId).events.at(-1);
    expect(last).toMatchObject({ kind: "session_end", detail: "interrupted: the core stopped" });
  });

  it("an error in the loop fails the session, stops the engine and goes up", async () => {
    const id = await world.addProfile();
    const { sessions } = await h.plan([id]);
    h.browse = async () => {
      throw new Error("the snapshot shape changed");
    };
    await expect(h.run(sessions[0]!)).rejects.toThrow("the snapshot shape changed");
    expect(h.row(sessions[0]!.id)).toMatchObject({ state: "failed", stopReason: null });
    expect(h.fakeSessions.stops).toEqual([id]);
  });

  it.each([
    ["solved", { outcome: "solved", errorCode: null }, true],
    ["gone during the delay", { outcome: "gone", errorCode: null }, true],
    ["failed", { outcome: "failed", errorCode: "ERROR_CAPTCHA_UNSOLVABLE" }, false],
    ["no-solver", { outcome: "no-solver", errorCode: null }, false],
    ["skipped", { outcome: "skipped", errorCode: "kind-off" }, false],
    ["no challenge the detector sees", { outcome: "gone", errorCode: "no_challenge" }, false],
  ] as const)("captcha-solvers D11: a chain result of %s lets the session go on: %s", async (_name, result, goesOn) => {
    const id = await world.addProfile();
    const { sessions } = await h.plan([id]);
    const solved: string[] = [];
    h.captcha = {
      solvingOn: async () => true,
      solve: async (profileId) => (solved.push(profileId), { kind: "turnstile", solverId: "builtin", mode: "puzzle", attempts: 1, ...result }),
    };
    let answer: boolean | undefined;
    h.browse = async (input) => {
      answer = await input.solveCaptcha?.();
      return outcome();
    };
    await h.run(sessions[0]!);
    expect(solved).toEqual([id]);
    expect(answer).toBe(goesOn);
  });

  it("captcha-solvers 2.13: with solving off for the profile, the rule never asks the chain", async () => {
    const id = await world.addProfile();
    const { sessions } = await h.plan([id]);
    let asked = false;
    h.captcha = { solvingOn: async () => false, solve: async () => ((asked = true), { outcome: "solved", kind: null, solverId: null, mode: null, attempts: 0, errorCode: null }) };
    let answer: boolean | undefined;
    h.browse = async (input) => {
      answer = await input.solveCaptcha?.();
      return outcome();
    };
    await h.run(sessions[0]!);
    expect(answer).toBe(false);
    expect(asked).toBe(false);
  });
});
