// End to end through the wiring of buildSolvers (captcha-solvers spec 3.3): the
// real detector, chain, Built-in, provider adapter, delivery and success checks.
// Turnstile runs on the fake engine's /challenge page in a launched profile; the
// reCAPTCHA case runs a fake provider token on the recaptcha.html fixture.

import { afterEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SOLVER_ENTRIES, type SolveCaptchaResult, type SolverEventsResponse, type TabInfo } from "@antidetect/contracts";
import { openDatabase, type Db } from "@antidetect/profiles";
import { createInMemoryKeychain } from "@antidetect/proxy";
import type { ProfileSummary } from "../../src/index.ts";
import type { LaunchedSession } from "../../src/sessionManager.ts";
import { buildSolvers, type Solvers } from "../../src/solvers/buildSolvers.ts";
import { PROVIDER_REGISTRY } from "../../src/solvers/providers/registry.ts";
import { postJson, requestJson, startCoreHarness, type CoreHarness } from "../support/coreHarness.ts";
import { atFake, FAKE_SOLUTION, startFakeProvider, type FakeProvider } from "./fakeProvider.ts";
import { instantClock, ScriptedTab, TAB, testLog } from "./support/solvePage.ts";

// A fake engine launch takes seconds on a heavily loaded machine.
const TIMEOUT = 60_000;
const quiet = { info: () => undefined, warn: () => undefined };
const TURNSTILE_PAGE = "https://shop.example/challenge";
const RESPONSE_FIELD = `document.querySelector('[name="cf-turnstile-response"]').value`;

describe("Built-in on the fake engine /challenge page in a running profile", () => {
  let dir: string;
  let harness: CoreHarness;

  afterEach(async () => {
    await harness.service.stop();
    await rm(dir, { recursive: true, force: true });
  });

  async function launchOn(url: string): Promise<{ profileId: string; tabId: string; harness: CoreHarness }> {
    dir = await mkdtemp(join(tmpdir(), "antidetect-solvers-e2e-"));
    harness = await startCoreHarness(dir, undefined, { solvers: { clock: instantClock(), random: () => 0.5, log: quiet } });
    const profile = await postJson<ProfileSummary>(harness.base, "/api/profiles", { name: "Solver", deviceProfileId: "dev-desktop" });
    await postJson(harness.base, `/api/profiles/${profile.id}/launch`);
    const automation = harness.sessions.get(profile.id)!.automation;
    await automation.navigate(url);
    const tabId = (await automation.listTabs())[0]!.id;
    return { profileId: profile.id, tabId, harness };
  }

  it("the watcher solves the widget with solving on by default and logs one solved row", { timeout: TIMEOUT }, async () => {
    const { profileId, tabId } = await launchOn(TURNSTILE_PAGE);
    const solvers = harness.solvers!;

    await solvers.watchers.tick();
    expect(solvers.watchers.watchedProfileIds()).toEqual([profileId]);
    await solvers.watchers.idle();

    const events = await requestJson<SolverEventsResponse>(harness.base, "GET", `/api/solvers/events?profileId=${profileId}`);
    expect(events.status).toBe(200);
    expect(events.body.events).toHaveLength(1);
    expect(events.body.events[0]).toMatchObject({ profileId, tabId, host: "shop.example", kind: "turnstile", solverId: "builtin", attempt: 1, outcome: "solved", costCents: 0 });
    expect(events.body.today).toMatchObject({ solved: 1, failed: 0, paid: 0 });
    const field = await harness.sessions.get(profileId)!.automation.evaluate(RESPONSE_FIELD, "isolated", { tab: tabId });
    expect(field.json).toBe("fake-challenge-token");
  });

  it("captcha_state and solve_captcha reach the service over the tool route", { timeout: TIMEOUT }, async () => {
    const { profileId, tabId } = await launchOn(TURNSTILE_PAGE);

    const state = await requestJson<{ challenges: unknown[] }>(harness.base, "POST", `/api/profiles/${profileId}/tools/captcha_state`, { tab: tabId });
    expect(state.status).toBe(200);
    expect(state.body.challenges).toEqual([expect.objectContaining({ kind: "turnstile", coveredBy: ["builtin"] })]);

    const solved = await requestJson<SolveCaptchaResult>(harness.base, "POST", `/api/profiles/${profileId}/tools/solve_captcha`, { tab: tabId });
    expect(solved.status).toBe(200);
    expect(solved.body).toEqual({ outcome: "solved", kind: "turnstile", solverId: "builtin", mode: "puzzle", attempts: 1, errorCode: null });
  });
});

describe("a provider token on the reCAPTCHA fixture", () => {
  const PAGE = "https://demo.example/recaptcha";
  const KEY = "6LeIxAcTAAAAAJcZVRqyHh71UMIEGNQ_MXjiZKhI"; // public site key: gitleaks:allow
  const ANCHOR = `https://www.google.com/recaptcha/api2/anchor?ar=1&k=${KEY}&hl=en&size=normal`;
  let db: Db;
  let fake: FakeProvider;
  let solvers: Solvers;

  afterEach(async () => {
    await solvers.watchers.stop();
    await fake.close();
    db.close();
  });

  // The fixture page; its callback records the token, and the site then navigates.
  function fixtureTab(): { tab: ScriptedTab; seen: { tokens: unknown; field: unknown } } {
    const html = readFileSync(join(import.meta.dirname, "../fixtures/solvers/recaptcha.html"), "utf8");
    const tab = new ScriptedTab(html, PAGE);
    tab.read("window.onCaptcha = (token) => { window.solvedWith = (window.solvedWith || []).concat(token); }; true");
    tab.addFrame({ frameId: "f2", url: ANCHOR, visible: true, box: { x: 40, y: 180, width: 304, height: 78 } }, '<span id="recaptcha-anchor" aria-checked="false"></span>');
    const seen: { tokens: unknown; field: unknown } = { tokens: null, field: null };
    tab.onRead = () => {
      if (seen.tokens !== null || tab.read("(window.solvedWith || []).length") === 0) return;
      seen.tokens = tab.read("window.solvedWith");
      seen.field = tab.read("document.querySelector('#g-recaptcha-response').value");
      tab.navigate(`${PAGE}/done`, "<title>Thanks</title>");
    };
    return { tab, seen };
  }

  it("the watcher sends a proxyless task, delivers the token to the field and callback, and logs a paid solved row", { timeout: TIMEOUT }, async () => {
    fake = await startFakeProvider();
    db = openDatabase(":memory:");
    db.prepare(
      `INSERT INTO profiles (id, name, device_profile_id, user_data_dir, seed_canvas, seed_audio, seed_webgl, seed_rects, created_at)
       VALUES ('p1', 'p1', 'device', '/tmp/none', 's', 's', 's', 's', '2026-11-01T00:00:00.000Z')`,
    ).run();
    const { tab, seen } = fixtureTab();
    const tabs: TabInfo[] = [{ id: TAB, url: PAGE, title: "reCAPTCHA demo", windowId: "w1", active: true, default: true }];
    const automation = Object.assign(tab.client(), { listTabs: async () => tabs });
    const session = { profileId: "p1", sessionId: "s1", automation, userAgent: "Mozilla/5.0 Test" } as unknown as LaunchedSession;
    const log = testLog();
    solvers = buildSolvers({
      db,
      keychain: createInMemoryKeychain(),
      sessions: { get: () => session, listActive: () => [session] },
      lane: (_profileId, _tabId, task) => task(),
      modeOf: () => "inherit",
      isSyncFollower: () => false,
      now: () => new Date("2026-12-02T10:00:00.000Z"),
      providerEntries: PROVIDER_REGISTRY.map((entry) => atFake(entry, fake)),
      clock: instantClock(),
      random: () => 0.5,
      log,
    });
    await solvers.service.setKey("capsolver", "fake-capsolver-key");
    solvers.service.updateSettings({ chain: SOLVER_ENTRIES.map(({ id, mode }) => ({ id, mode, enabled: mode === "token" })) });

    await solvers.watchers.tick();
    await solvers.watchers.idle();

    const created = fake.requestsTo("/createTask");
    expect(created).toHaveLength(1);
    expect(created[0]!.body.task).toEqual({ type: "ReCaptchaV2TaskProxyLess", websiteURL: PAGE, websiteKey: KEY });
    expect(JSON.stringify(fake.requests)).not.toMatch(/cookie/i);
    expect(seen.tokens).toEqual([FAKE_SOLUTION.gRecaptchaResponse]);
    expect(seen.field).toBe(FAKE_SOLUTION.gRecaptchaResponse);
    const events = solvers.service.events(50).events;
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ profileId: "p1", host: "demo.example", kind: "recaptcha-v2", solverId: "capsolver", outcome: "solved", errorCode: null });
    expect(events[0]!.costCents).toBeGreaterThan(0);
    expect(log.lines.join("\n")).not.toContain("fake-capsolver-key");
  });

  it("wires the ten chain entries of the puzzle mode spec, with the vision entries as puzzle entries for both grids", async () => {
    fake = await startFakeProvider();
    db = openDatabase(":memory:");
    solvers = buildSolvers({
      db,
      keychain: createInMemoryKeychain(),
      sessions: { get: () => undefined, listActive: () => [] },
      lane: (_profileId, _tabId, task) => task(),
      modeOf: () => "inherit",
      isSyncFollower: () => false,
      now: () => new Date("2026-12-06T10:00:00.000Z"),
      providerEntries: PROVIDER_REGISTRY.map((entry) => atFake(entry, fake)),
      log: quiet,
    });
    const view = await solvers.service.view();
    expect(view.solvers.map(({ id, mode }) => ({ id, mode }))).toEqual(SOLVER_ENTRIES);
    expect(view.solvers.slice(1, 3).map(({ id, mode, label, paid, kinds, enabled, keySet }) => ({ id, mode, label, paid, kinds: [...kinds].sort(), enabled, keySet }))).toEqual([
      { id: "claude-vision", mode: "puzzle", label: "Claude vision", paid: true, kinds: ["hcaptcha", "recaptcha-v2"], enabled: true, keySet: false },
      { id: "openai-vision", mode: "puzzle", label: "OpenAI vision", paid: true, kinds: ["hcaptcha", "recaptcha-v2"], enabled: true, keySet: false },
    ]);
  });
});
