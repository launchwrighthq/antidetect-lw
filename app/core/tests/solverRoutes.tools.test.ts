// captcha_state and solve_captcha over the HTTP tool route of python-client spec
// 2.3 (captcha-solvers spec 2.11, D9). The core solver service is the captcha
// port of the dispatcher with no adapter, so the type check below fails when the
// two interfaces drift apart.

import { describe, expect, it } from "vitest";
import type { EngineMethod, EngineParams, EngineResult, SolveCaptchaResult, TabId } from "@antidetect/contracts";
import { createToolDispatcher, type CaptchaSolverPort, type ControllerResolver, type EngineController } from "@antidetect/mcp";
import { CoreApi, buildHttpApi, type CoreContext } from "../src/index.ts";
import type { CoveredChallenge, SolverService } from "../src/solvers/types.ts";

const CHALLENGE: CoveredChallenge = {
  kind: "recaptcha-v2",
  tabId: "t1",
  frameId: "f4",
  host: "www.google.com",
  pageUrl: "https://www.google.com/recaptcha/api2/demo",
  siteKey: "6LeIxAcTAAAAAJcZVRqyHh71UMIEGNQ_MXjiZKhI", // public site key: gitleaks:allow
  options: { invisible: false },
  box: { x: 10, y: 20, width: 304, height: 78 },
  coveredBy: ["builtin", "capsolver"],
  covering: [
    { id: "builtin", mode: "puzzle" },
    { id: "capsolver", mode: "puzzle" },
    { id: "capsolver", mode: "token" },
  ],
};

const SOLVED: SolveCaptchaResult = { outcome: "solved", kind: "recaptcha-v2", solverId: "capsolver", mode: "puzzle", attempts: 2, errorCode: null };

interface Call {
  method: string;
  profileId: string;
  tabId: TabId;
  timeoutMs?: number;
}

function solverService(calls: Call[]): Pick<SolverService, "state" | "solveNow"> {
  return {
    async state(profileId, tabId) {
      calls.push({ method: "state", profileId, tabId });
      return [CHALLENGE];
    },
    async solveNow(profileId, tabId, timeoutMs) {
      calls.push({ method: "solveNow", profileId, tabId, timeoutMs });
      return SOLVED;
    },
  };
}

// Answers only listTabs, which the dispatcher reads to find the default tab.
const controller: EngineController = {
  async call<M extends EngineMethod>(method: M, _params: EngineParams<M>): Promise<EngineResult<M>> {
    if (method !== "listTabs") throw new Error(`the stub engine has no ${method}`);
    const tabs = [{ id: "t1", url: "https://www.google.com/", title: "", windowId: "w1", active: true, default: true }];
    return { tabs } as unknown as EngineResult<M>;
  },
  pointAt: async () => ({ ok: true }),
  keyboard: async () => ({ ok: true }),
};

const resolver: ControllerResolver = {
  resolve: () => ({ id: "p1", controller }),
  list: () => [],
};

function core(calls: Call[]) {
  const port: CaptchaSolverPort = solverService(calls);
  const tools = createToolDispatcher(resolver, { captcha: port });
  // runTool checks that profile p1 exists and runs before it dispatches.
  const profiles = { get: async (id: string) => (id === "p1" ? { id } : null) };
  const sessions = { get: (id: string) => (id === "p1" ? {} : undefined) };
  return buildHttpApi(new CoreApi({ tools, profiles, sessions } as unknown as CoreContext));
}

describe("the captcha tools over POST /api/profiles/:id/tools/:name", () => {
  it("answers captcha_state for the default tab without the box, the page URL or the options", async () => {
    const calls: Call[] = [];
    const app = core(calls);
    const response = await app.inject({ method: "POST", url: "/api/profiles/p1/tools/captcha_state", payload: {} });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      challenges: [
        {
          kind: "recaptcha-v2",
          frameId: "f4",
          host: "www.google.com",
          siteKey: CHALLENGE.siteKey,
          coveredBy: ["builtin", "capsolver"],
          covering: CHALLENGE.covering,
        },
      ],
    });
    expect(calls).toEqual([{ method: "state", profileId: "p1", tabId: "t1" }]);
    await app.close();
  });

  it("runs solve_captcha on the named tab with its timeout", async () => {
    const calls: Call[] = [];
    const app = core(calls);
    const response = await app.inject({
      method: "POST",
      url: "/api/profiles/p1/tools/solve_captcha",
      payload: { tab: "t7", timeoutMs: 60000 },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual(SOLVED);
    expect(calls).toEqual([{ method: "solveNow", profileId: "p1", tabId: "t7", timeoutMs: 60000 }]);
    await app.close();
  });

  it("answers 400 invalid_argument for a timeout out of range", async () => {
    const calls: Call[] = [];
    const app = core(calls);
    const response = await app.inject({ method: "POST", url: "/api/profiles/p1/tools/solve_captcha", payload: { timeoutMs: 10 } });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ code: "invalid_argument" });
    expect(calls).toEqual([]);
    await app.close();
  });
});
