// D3 and D7: over fixture pages with forms, carts, logins, ads, downloads and
// new-tab links, every robot call is on the allowlist, no call uses world
// main, text goes only into the search element, Enter follows the term, and
// no click lands on a denied target. The wrapper refuses each forbidden call.

import { describe, expect, it } from "vitest";
import { runBrowsingLoop } from "../../src/warmup/browsingLoop.ts";
import { ROBOT_SCRIPTS } from "../../src/warmup/linkRead.ts";
import { createRobotTools, guardRobotCall, guardToolRunner, ROBOT_TOOL_ALLOWLIST, RobotToolRefused } from "../../src/warmup/robotTools.ts";
import { warmupSeed } from "../../src/warmup/seededRandom.ts";
import { fixtureGlobalList, fixtureList, loadPages, loopHarness, SEARCH_TERMS, type FakeCall } from "./fakeRobotTools.ts";

const pages = loadPages("sites.json", "search.json");
const SEEDS = Array.from({ length: 12 }, (_, day) => warmupSeed("plan-allow", "profile-allow", day + 1));
const allowed: ReadonlySet<string> = new Set(ROBOT_TOOL_ALLOWLIST);
const navigable = new Set([...fixtureList.sites, ...fixtureGlobalList.sites].map((site) => site.url).concat(fixtureList.searchEngine as string));

async function runSeed(seed: string, touch = false): Promise<FakeCall[]> {
  const harness = loopHarness(pages, seed, { touch });
  const outcome = await runBrowsingLoop(harness.input);
  expect(["done", "stopped"]).toContain(outcome.end);
  return harness.web.calls;
}

describe("tool allowlist over fixture pages (spec 2.7, D3, D7)", () => {
  it.each(SEEDS)("seed %s calls only allowed tools in allowed ways", async (seed) => {
    const calls = await runSeed(seed);
    calls.forEach((call, index) => {
      expect(allowed.has(call.name), call.name).toBe(true);
      expect(call.args.world === undefined || call.args.world === "isolated").toBe(true);
      if (call.name === "evaluate") expect(ROBOT_SCRIPTS).toContain(call.args.script);
      expect(call.hit?.forbidden ?? false, `${call.name} hit ${call.hit?.label ?? ""} on ${call.url}`).toBe(false);
      if (call.name === "navigate") expect(navigable.has(String(call.args.url)), String(call.args.url)).toBe(true);
      if (call.name === "type") {
        expect(call.url).toBe("https://www.search.example/");
        expect(call.args.ref).toBe("q");
        expect(SEARCH_TERMS).toContain(call.args.text);
      }
      if (call.name === "press_key") {
        expect(call.args.key).toBe("Enter");
        expect(calls[index - 1]?.name).toBe("type");
        expect(calls[index - 1]?.args.ref).toBe(call.args.ref);
      }
    });
  });

  it("closes each tab that a click opens", async () => {
    let opened = 0;
    let closed = 0;
    for (const seed of SEEDS) {
      const calls = await runSeed(seed);
      opened += calls.filter((call) => call.hit?.label === "https://www.news.example/wirtschaft/boerse" && call.url === "https://www.news.example/").length;
      closed += calls.filter((call) => call.name === "close_tab").length;
    }
    expect(opened).toBeGreaterThan(0);
    expect(closed).toBe(opened);
  });

  it("searches, answers banners and leaves the login wall across the seeds", async () => {
    const all = (await Promise.all(SEEDS.map((seed) => runSeed(seed)))).flat();
    expect(all.some((call) => call.name === "type")).toBe(true);
    expect(all.some((call) => call.name === "click_at" && call.hit !== undefined)).toBe(true);
    expect(all.some((call) => call.hit?.kind === "frame_button")).toBe(true);
    expect(all.some((call) => call.hit?.kind === "element" && call.hit.label === "Abspielen")).toBe(true);
    expect(all.filter((call) => call.url === "https://www.forum.example/").every((call) => call.name !== "click_at" && call.name !== "type")).toBe(true);
  });

  it("sends no mouse_move on a touch profile", async () => {
    const calls = await runSeed(SEEDS[0] as string, true);
    expect(calls.some((call) => call.name === "mouse_move")).toBe(false);
  });
});

describe("the robot tool wrapper", () => {
  const forbidden: Array<[string, Record<string, unknown>]> = [
    ["fill", { ref: "e1", text: "x" }],
    ["keyboard_type", { text: "secret" }],
    ["keyboard_press", { key: "Enter" }],
    ["locator_fill", { selector: "input", text: "x" }],
    ["locator_type", { selector: "input", text: "x" }],
    ["locator_evaluate", { selector: "a", script: "(el) => el.click()" }],
    ["wait_for_function", { expression: "true" }],
    ["set_input_files", { ref: "e1", paths: ["/etc/hosts"] }],
    ["new_tab", { url: "https://www.news.example/" }],
    ["set_cookies", { cookies: [] }],
    ["evaluate", { script: "document.title", world: "isolated" }],
    ["evaluate", { script: ROBOT_SCRIPTS[0], world: "main" }],
    ["evaluate", { script: "window.secret = 1" }],
    ["locator_click", { selector: "a", script: "(el) => el" }],
    ["press_key", { ref: "q", key: "Tab" }],
    ["press_key", { ref: "q" }],
  ];

  it.each(forbidden)("refuses %s %j", async (name, args) => {
    expect(() => guardRobotCall(name, args)).toThrow(RobotToolRefused);
    const run = guardToolRunner(async () => ({ ok: true }));
    await expect(run(name, args)).rejects.toThrow(RobotToolRefused);
  });

  it("lets the typed methods through and sends only the fixed scripts", async () => {
    const seen: Array<{ name: string; args: Record<string, unknown> }> = [];
    const tools = createRobotTools(async (name, args) => {
      seen.push({ name, args });
      if (name === "evaluate") return { kind: "script", world: "isolated", ok: true, json: { url: "https://a.example/", title: "", viewport: { width: 10, height: 10 }, passwordInput: false, textBlocks: [], links: [] } };
      if (name === "get_cookies") return { cookies: [{}, {}, {}] };
      if (name === "screenshot") return { pngBase64: "iVBORw0KGgo=" };
      return { ok: true };
    });
    await tools.readLinks();
    await tools.readPage();
    await tools.pressEnter("q");
    await tools.dismissDialogs();
    expect(await tools.cookieCount()).toBe(3);
    expect([...(await tools.screenshot()).subarray(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
    expect(seen.filter((call) => call.name === "evaluate").map((call) => call.args)).toEqual(ROBOT_SCRIPTS.map((script) => ({ script, world: "isolated" })));
    expect(seen.find((call) => call.name === "set_dialog_policy")?.args).toEqual({ action: "dismiss" });
  });
});
