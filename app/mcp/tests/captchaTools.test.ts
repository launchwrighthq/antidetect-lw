// captcha_state and solve_captcha of captcha-solvers spec 2.11 (D9): the profile
// and tab each tool hands the solver port, the timeout default and range, the
// state entry shape, the sync refusal, and a server with no solver service.
// Puzzle mode spec D8: results carry mode, state entries carry covering.

import { describe, expect, it } from "vitest";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { mcpTools, SOLVE_CAPTCHA_TIMEOUT_MS, type SolveCaptchaResult, type TabId } from "@antidetect/contracts";
import { sampleDesktopConfig } from "@antidetect/fake-engine";
import { createToolDispatcher, isInputTool, type CaptchaSolverPort, type DetectedCaptcha } from "../src/index.ts";
import { fakeController, resolverFor, singleResolver, type InProcessController } from "./fakeController.ts";

interface PortCall {
  method: "state" | "solveNow";
  profileId: string;
  tabId: TabId;
  timeoutMs?: number;
}

const SOLVED: SolveCaptchaResult = { outcome: "solved", kind: "turnstile", solverId: "builtin", mode: "puzzle", attempts: 1, errorCode: null };

function fakePort(found: DetectedCaptcha[] = []): CaptchaSolverPort & { calls: PortCall[] } {
  const calls: PortCall[] = [];
  return {
    calls,
    async state(profileId, tabId) {
      calls.push({ method: "state", profileId, tabId });
      return found;
    },
    async solveNow(profileId, tabId, timeoutMs) {
      calls.push({ method: "solveNow", profileId, tabId, timeoutMs });
      return SOLVED;
    },
  };
}

async function launched(userDataDir: string): Promise<InProcessController> {
  const controller = fakeController();
  await controller.call("launch", { deviceConfig: sampleDesktopConfig(), proxy: null, userDataDir });
  return controller;
}

async function defaultTab(controller: InProcessController): Promise<TabId> {
  const { tabs } = await controller.call("listTabs", {});
  return tabs.find((tab) => tab.default)!.id;
}

function text(result: CallToolResult): string {
  return (result.content as { text: string }[])[0]?.text ?? "";
}

describe("captcha_state", () => {
  it("answers each challenge with null for a missing frame and key", async () => {
    const controller = await launched("/tmp/captcha-state");
    const port = fakePort([
      {
        kind: "recaptcha-v2",
        frameId: "f3",
        host: "example.com",
        siteKey: "6Le-wvkSAAAAAPBMRTvw0Q4Muexq9bi0DJwx_mJ-",
        coveredBy: ["builtin", "capsolver"],
        covering: [
          { id: "builtin", mode: "puzzle" },
          { id: "capsolver", mode: "puzzle" },
          { id: "capsolver", mode: "token" },
        ],
      },
      { kind: "cloudflare-challenge", host: "shop.example.com", coveredBy: [], covering: [] },
    ]);
    const dispatcher = createToolDispatcher(singleResolver(controller), { captcha: port });
    const result = await dispatcher.run("captcha_state", {});
    expect(result.structuredContent).toEqual({
      challenges: [
        {
          kind: "recaptcha-v2",
          frameId: "f3",
          host: "example.com",
          siteKey: "6Le-wvkSAAAAAPBMRTvw0Q4Muexq9bi0DJwx_mJ-",
          coveredBy: ["builtin", "capsolver"],
          covering: [
            { id: "builtin", mode: "puzzle" },
            { id: "capsolver", mode: "puzzle" },
            { id: "capsolver", mode: "token" },
          ],
        },
        { kind: "cloudflare-challenge", frameId: null, host: "shop.example.com", siteKey: null, coveredBy: [], covering: [] },
      ],
    });
    expect(port.calls).toEqual([{ method: "state", profileId: "p1", tabId: await defaultTab(controller) }]);
  });

  it("hands the named profile and tab to the port", async () => {
    const port = fakePort();
    const resolver = resolverFor([
      { id: "p1", name: "One", controller: await launched("/tmp/captcha-one"), focused: true },
      { id: "p2", name: "Two", controller: await launched("/tmp/captcha-two") },
    ]);
    const dispatcher = createToolDispatcher(resolver, { captcha: port });
    await dispatcher.run("captcha_state", { profile: "Two", tab: "t9" });
    expect(port.calls).toEqual([{ method: "state", profileId: "p2", tabId: "t9" }]);
  });

  it("is a read tool that a sync does not refuse", () => {
    expect(isInputTool("captcha_state")).toBe(false);
  });
});

describe("solve_captcha", () => {
  it("runs the chain with the default timeout and answers its result with the mode", async () => {
    const controller = await launched("/tmp/captcha-solve");
    const port = fakePort();
    const dispatcher = createToolDispatcher(singleResolver(controller), { captcha: port });
    const result = await dispatcher.run("solve_captcha", {});
    expect(result.structuredContent).toEqual(SOLVED);
    expect(port.calls).toEqual([
      { method: "solveNow", profileId: "p1", tabId: await defaultTab(controller), timeoutMs: SOLVE_CAPTCHA_TIMEOUT_MS },
    ]);
  });

  it("passes timeoutMs and refuses one outside 1000 to 900000", async () => {
    const port = fakePort();
    const dispatcher = createToolDispatcher(singleResolver(await launched("/tmp/captcha-timeout")), { captcha: port });
    await dispatcher.run("solve_captcha", { timeoutMs: 45000 });
    expect(port.calls.at(-1)?.timeoutMs).toBe(45000);
    expect(text(await dispatcher.call("solve_captcha", { timeoutMs: 999 }))).toContain("timeoutMs must be an integer of 1000 or more");
    expect(text(await dispatcher.call("solve_captcha", { timeoutMs: 900001 }))).toContain("timeoutMs must be at most 900000");
    expect(port.calls).toHaveLength(1);
  });

  it("is refused on a profile that a sync drives, and the port is not called", async () => {
    const port = fakePort();
    const resolver = resolverFor([{ id: "f1", name: "Follower", controller: await launched("/tmp/captcha-sync") }]);
    const dispatcher = createToolDispatcher(resolver, {
      captcha: port,
      inputGuard: () => ({ leaderName: "Leader One" }),
    });
    await expect(dispatcher.run("solve_captcha", { profile: "f1" })).rejects.toMatchObject({ code: "sync_active" });
    expect((await dispatcher.run("captcha_state", { profile: "f1" })).isError).toBeFalsy();
    expect(port.calls.map((call) => call.method)).toEqual(["state"]);
  });

  it("does not wait for the tab lane, so the service can take that lane itself", async () => {
    const controller = await launched("/tmp/captcha-lane");
    const tab = await defaultTab(controller);
    let dispatcher!: ReturnType<typeof createToolDispatcher>;
    const port: CaptchaSolverPort = {
      state: async () => [],
      solveNow: (profileId, tabId) => dispatcher.runOnTab(profileId, tabId, async () => SOLVED),
    };
    dispatcher = createToolDispatcher(singleResolver(controller), { captcha: port });
    expect((await dispatcher.run("solve_captcha", { tab })).structuredContent).toEqual(SOLVED);
  });
});

describe("tool descriptions (puzzle mode spec 3.2)", () => {
  it("name mode in solve_captcha and covering in captcha_state", () => {
    const description = (name: string): string => mcpTools.find((tool) => tool.name === name)?.description ?? "";
    expect(description("solve_captcha")).toContain("mode");
    expect(description("solve_captcha")).toMatch(/token .*puzzle/);
    expect(description("captcha_state")).toContain("covering");
  });
});

describe("a server with no solver service", () => {
  it("fails both tools with solvers_unavailable", async () => {
    const dispatcher = createToolDispatcher(singleResolver(await launched("/tmp/captcha-none")));
    expect(text(await dispatcher.call("captcha_state", {}))).toMatch(/^solvers_unavailable: /);
    expect(text(await dispatcher.call("solve_captcha", {}))).toMatch(/^solvers_unavailable: /);
  });
});
