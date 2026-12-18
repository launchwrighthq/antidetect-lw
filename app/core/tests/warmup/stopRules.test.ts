// D8: each stop rule fixture of spec 2.9 gives its end state and reason. A
// captcha records a stop event with a PNG, a login wall makes the robot leave
// the site and the third one ends the session, and a proxy failure gives
// failed/proxy_failed.

import { describe, expect, it } from "vitest";
import type { WarmupStopReason } from "@antidetect/contracts";
import { runBrowsingLoop, type BrowsingInput } from "../../src/warmup/browsingLoop.ts";
import { CHALLENGE_WAIT_MS } from "../../src/warmup/pageChecks.ts";
import { loadPages, loopHarness, siteList } from "./fakeRobotTools.ts";

const pages = loadPages("stops.json");
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const FIVE_MINUTES_MS = 300_000;

function harnessFor(urls: string[], overrides: Partial<BrowsingInput> = {}) {
  const list = siteList("builtin:DE", urls.map((url) => ({ url, theme: "news" as const })));
  return loopHarness(pages, `stops:${urls.join(",")}`, {
    lists: [list],
    globalList: null,
    budgetMs: FIVE_MINUTES_MS,
    options: { search: false, video: false, cookieBanners: "accept" },
    ...overrides,
  });
}

describe("stop rules (spec 2.9, D8)", () => {
  it.each([
    ["a visible Turnstile frame", "https://www.turnstile.example/"],
    ["a visible reCAPTCHA frame", "https://www.recaptcha.example/"],
    ["a Google /sorry/ page", "https://www.sorry.example/"],
    ["a challenge title that stays 15 s", "https://www.challenge-stays.example/"],
  ])("%s stops the session as captcha with a PNG stop event", async (_name, url) => {
    const harness = harnessFor([url]);
    const outcome = await runBrowsingLoop(harness.input);
    expect(outcome.end).toBe("stopped");
    expect(outcome.reason).toBe("captcha");
    const stop = harness.events.at(-1);
    expect(stop?.kind).toBe("stop");
    expect(stop?.detail).toBe("captcha");
    expect([...(stop?.screenshot ?? Buffer.alloc(0)).subarray(0, 8)]).toEqual(PNG_SIGNATURE);
    expect(stop?.url).not.toContain("?");
    expect(harness.web.calls.at(-1)?.name).toBe("screenshot");
    expect(harness.web.named("click_at")).toHaveLength(0);
  });

  it("waits the 15 s of a challenge title before it calls it a captcha", async () => {
    const harness = harnessFor(["https://www.challenge-stays.example/"]);
    await runBrowsingLoop(harness.input);
    expect(harness.clock.elapsedMs()).toBeGreaterThanOrEqual(CHALLENGE_WAIT_MS);
  });

  it.each([
    ["a challenge title that clears", "https://www.challenge-clears.example/"],
    ["a hidden captcha frame", "https://www.hidden-captcha.example/"],
  ])("%s is no captcha", async (_name, url) => {
    const harness = harnessFor([url]);
    const outcome = await runBrowsingLoop(harness.input);
    expect(outcome.end).toBe("done");
    expect(harness.events.some((event) => event.kind === "stop")).toBe(false);
    expect(harness.events.some((event) => event.kind === "scroll")).toBe(true);
  });

  it("leaves a login wall and goes on with the next site", async () => {
    const harness = harnessFor(["https://www.password.example/", "https://www.plain.example/"]);
    const outcome = await runBrowsingLoop(harness.input);
    expect(outcome.end).toBe("done");
    const walls = harness.events.filter((event) => event.kind === "login_wall");
    expect(walls.length).toBeGreaterThanOrEqual(1);
    expect(walls.length).toBeLessThan(3);
    const wallIndex = harness.events.findIndex((event) => event.kind === "login_wall");
    expect(harness.events.slice(wallIndex + 1).some((event) => event.kind === "navigate" && event.url === "https://www.plain.example/")).toBe(true);
    expect(harness.web.calls.filter((call) => call.url === "https://www.password.example/").some((call) => call.name === "scroll" || call.name === "type")).toBe(false);
  });

  it("counts a redirect to a deny path as a login wall", async () => {
    const harness = harnessFor(["https://www.redirect-login.example/", "https://www.plain.example/"]);
    await runBrowsingLoop(harness.input);
    expect(harness.events.find((event) => event.kind === "login_wall")?.url).toBe("https://www.redirect-login.example/konto/anmelden");
  });

  it("M1: reports the walled and the clear list sites of the session", async () => {
    const harness = harnessFor(["https://www.password.example/", "https://www.redirect-login.example/", "https://www.plain.example/"]);
    const outcome = await runBrowsingLoop(harness.input);
    expect([...outcome.loginWalls.walled].sort()).toEqual(["www.password.example", "www.redirect-login.example"]);
    expect(outcome.loginWalls.clear).toEqual(["www.plain.example"]);
  });

  it("ends the session at the third login wall", async () => {
    const harness = harnessFor(["https://www.password.example/", "https://www.password2.example/", "https://www.password3.example/"]);
    const outcome = await runBrowsingLoop(harness.input);
    expect(outcome).toMatchObject({ end: "stopped", reason: "login_wall" });
    expect(harness.events.filter((event) => event.kind === "login_wall")).toHaveLength(3);
    expect(harness.events.at(-1)).toMatchObject({ kind: "stop", detail: "login_wall" });
  });

  it.each([
    ["ERR_PROXY_*", ["https://www.proxy-down.example/"]],
    ["ERR_TUNNEL_*", ["https://www.tunnel-down.example/"]],
    ["ERR_SOCKS_*", ["https://www.socks-down.example/"]],
    ["ERR_TIMED_OUT on two hosts in a row", ["https://www.slow-a.example/", "https://www.slow-b.example/"]],
  ])("%s ends the session as failed/proxy_failed", async (_name, urls) => {
    const harness = harnessFor(urls);
    const outcome = await runBrowsingLoop(harness.input);
    expect(outcome).toMatchObject({ end: "failed", reason: "proxy_failed" });
    expect(harness.events.at(-1)).toMatchObject({ kind: "stop", detail: "proxy_failed" });
    expect(harness.events.at(-1)?.screenshot).toBeUndefined();
  });

  it("ends the session as failed/navigation_failed after three failed navigations in a row", async () => {
    const harness = harnessFor(["https://www.gone-a.example/", "https://www.gone-b.example/", "https://www.gone-c.example/"]);
    const outcome = await runBrowsingLoop(harness.input);
    expect(outcome).toMatchObject({ end: "failed", reason: "navigation_failed" });
    expect(harness.web.named("navigate")).toHaveLength(3);
  });

  it("resets the failure count after a page loads", async () => {
    const harness = harnessFor(["https://www.gone-a.example/", "https://www.gone-b.example/", "https://www.plain.example/"]);
    const outcome = await runBrowsingLoop(harness.input);
    expect(outcome.end).toBe("done");
  });

  it("ends the session as stopped/geo_mismatch when the exit moves", async () => {
    let checks = 0;
    const harness = harnessFor(["https://www.plain.example/", "https://www.plain2.example/"], { exitMoved: async () => ++checks >= 2 });
    const outcome = await runBrowsingLoop(harness.input);
    expect(outcome).toMatchObject({ end: "stopped", reason: "geo_mismatch" });
    expect(outcome.pages).toBeGreaterThan(0);
  });

  it("ends the session at once as stopped/stopped_by_user when the signal aborts", async () => {
    const harness = harnessFor(["https://www.plain.example/", "https://www.plain2.example/"]);
    let callsAtAbort = -1;
    harness.input.record = (event) => {
      harness.events.push(event);
      if (event.kind === "navigate" && callsAtAbort < 0) {
        callsAtAbort = harness.web.calls.length;
        harness.controller.abort();
      }
    };
    const outcome = await runBrowsingLoop(harness.input);
    expect(outcome).toMatchObject({ end: "stopped", reason: "stopped_by_user" satisfies WarmupStopReason });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(harness.web.calls.length).toBe(callsAtAbort);
    expect(harness.events.at(-1)).toMatchObject({ kind: "stop", detail: "stopped_by_user" });
  });

  it("returns stopped_by_user without a tool call when the signal aborted before the start", async () => {
    const harness = harnessFor(["https://www.plain.example/"]);
    harness.controller.abort();
    const outcome = await runBrowsingLoop(harness.input);
    expect(outcome).toMatchObject({ end: "stopped", reason: "stopped_by_user", pages: 0 });
    expect(harness.web.calls).toHaveLength(0);
  });
});

describe("captcha rule with solving on (captcha-solvers 2.13, D11)", () => {
  it("goes on with the session after the chain solves the captcha", async () => {
    let asks = 0;
    const harness = harnessFor(["https://www.turnstile.example/"], { solveCaptcha: async () => (asks++, true) });
    const outcome = await runBrowsingLoop(harness.input);
    expect(asks).toBeGreaterThanOrEqual(1);
    expect(outcome.end).toBe("done");
    expect(harness.events.some((event) => event.kind === "stop")).toBe(false);
    expect(harness.events.some((event) => event.kind === "scroll")).toBe(true);
  });

  it("stops as captcha with a PNG stop event when the chain fails", async () => {
    const harness = harnessFor(["https://www.turnstile.example/"], { solveCaptcha: async () => false });
    const outcome = await runBrowsingLoop(harness.input);
    expect(outcome).toMatchObject({ end: "stopped", reason: "captcha" });
    expect([...(harness.events.at(-1)?.screenshot ?? Buffer.alloc(0)).subarray(0, 8)]).toEqual(PNG_SIGNATURE);
  });

  it("never asks the chain on a page with no captcha", async () => {
    let asks = 0;
    const harness = harnessFor(["https://www.plain.example/"], { solveCaptcha: async () => (asks++, true) });
    await runBrowsingLoop(harness.input);
    expect(asks).toBe(0);
  });
});
