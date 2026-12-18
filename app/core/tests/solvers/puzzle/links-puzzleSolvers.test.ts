// The puzzle links (captcha puzzle mode spec 2.3, 2.7, 2.8, D3, D6, D7, D9)
// with scripted vision models, an in-memory provider HTTP fake, the fake
// hCaptcha tab and a scripted reCAPTCHA grid driver. No request leaves the process.

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ProviderId } from "@antidetect/contracts";
import { StoppedTryError } from "../../../src/solvers/chain.ts";
import { ProviderError } from "../../../src/solvers/providers/providerErrors.ts";
import type { PostJson } from "../../../src/solvers/providers/postJson.ts";
import { PROVIDER_REGISTRY } from "../../../src/solvers/providers/registry.ts";
import { POINTS_INSTRUCTION } from "../../../src/solvers/puzzle/hcaptchaPoints.ts";
import { createPuzzleSolvers } from "../../../src/solvers/puzzle/puzzleSolvers.ts";
import { driveRecaptchaGrid } from "../../../src/solvers/puzzle/recaptchaDriver.ts";
import type { GridAsk } from "../../../src/solvers/puzzle/types.ts";
import { createServiceState, type ServiceState } from "../../../src/solvers/serviceState.ts";
import type { ProviderLink } from "../../../src/solvers/solverService.ts";
import type { Challenge } from "../../../src/solvers/types.ts";
import type { GridAnswer } from "../../../src/solvers/vision/gridAnswer.ts";
import type { ModelReply } from "../../../src/solvers/vision/visionModel.ts";
import { FakeHcaptchaTab, hcaptchaChallenge, ScriptedModel, steppedClock, TAB, visionContext } from "../vision/fakeHcaptcha.ts";

vi.mock("../../../src/solvers/puzzle/recaptchaDriver.ts", () => ({ driveRecaptchaGrid: vi.fn() }));

const KEY = "sk-test-0123456789abcdef"; // fake key: publish-audit: allow, gitleaks:allow
const ASK: GridAsk = {
  picture: "Z3JpZA==",
  width: 300,
  height: 300,
  rows: 3,
  columns: 3,
  prompt: "Select all images with traffic lights",
  candidates: [1, 2, 3, 4, 5, 6, 7, 8, 9],
  pageUrl: "https://www.google.com/recaptcha/api2/demo",
  siteKey: "6Le-wvkSAAAAAPBMRTvw0Q4Muexq9bi0DJwx_mJ-",
};
const RECAPTCHA: Challenge = { kind: "recaptcha-v2", tabId: TAB, host: "www.google.com", pageUrl: ASK.pageUrl, siteKey: ASK.siteKey, options: {} };
const driver = vi.mocked(driveRecaptchaGrid);

interface Sent {
  path: string;
  body: Record<string, unknown>;
}

// An in-memory createTask service: each path answers from its queue, then with an error.
function fakeHttp(replies: Record<string, unknown[]>): { http: PostJson; sent: Sent[] } {
  const sent: Sent[] = [];
  const http: PostJson = async (url, body) => {
    const path = new URL(url).pathname;
    sent.push({ path, body: body as Record<string, unknown> });
    const reply = replies[path]?.shift();
    if (reply === undefined) throw new Error(`the fake service has no reply left for ${path}`);
    return { status: 200, body: reply };
  };
  return { http, sent };
}

const keyError = { errorId: 1, errorCode: "ERROR_KEY_DENIED_ACCESS", errorDescription: `bad key ${KEY}` };

function gridAnswer(tiles: number[], usage = { inputTokens: 2000, outputTokens: 300 }): ModelReply<GridAnswer> {
  return { status: "answer", answer: { prompt: ASK.prompt, tiles, unsupported: false }, usage };
}

function setup(options: { http?: PostJson; key?: string | null } = {}) {
  const clock = steppedClock();
  const tab = new FakeHcaptchaTab(clock);
  const ctx = visionContext(tab, clock);
  const claude = new ScriptedModel([]);
  const openai = new ScriptedModel([]);
  const states = new Map<ProviderId, ServiceState>((["claude-vision", "openai-vision", "capsolver", "capzy", "2captcha", "anticaptcha"] as const).map((id) => [id, createServiceState(id)]));
  const key = options.key === undefined ? KEY : options.key;
  const links = createPuzzleSolvers({
    readKey: async () => key,
    states,
    entries: PROVIDER_REGISTRY,
    models: { "claude-vision": claude, "openai-vision": openai },
    ...(options.http ? { http: options.http } : {}),
  });
  const link = (id: ProviderId): ProviderLink => {
    const found = links.find((candidate) => candidate.id === id);
    if (!found) throw new Error(`no puzzle link ${id}`);
    return found;
  };
  return { clock, tab, ctx, claude, openai, states, links, link };
}

// The scripted grid driver: asks the source once per given ask and solves.
function driverAsks(asks: GridAsk[]): void {
  driver.mockImplementation(async (_challenge, ctx, source, tally) => {
    for (const ask of asks) {
      const reply = await source.answerGrid(ask, ctx);
      tally.cents += reply.costCents;
    }
    return undefined;
  });
}

beforeEach(() => {
  driver.mockReset();
});

describe("the puzzle links", () => {
  it("are paid puzzle entries in the order claude-vision, openai-vision, capsolver, 2captcha, anticaptcha with the kinds of 2.3", () => {
    const { links } = setup();
    expect(links.map((link) => ({ id: link.id, mode: link.mode, paid: link.paid, kinds: link.kinds }))).toEqual([
      { id: "claude-vision", mode: "puzzle", paid: true, kinds: ["recaptcha-v2", "hcaptcha"] },
      { id: "openai-vision", mode: "puzzle", paid: true, kinds: ["recaptcha-v2", "hcaptcha"] },
      { id: "capsolver", mode: "puzzle", paid: true, kinds: ["recaptcha-v2"] },
      { id: "2captcha", mode: "puzzle", paid: true, kinds: ["recaptcha-v2", "hcaptcha"] },
      { id: "anticaptcha", mode: "puzzle", paid: true, kinds: ["recaptcha-v2", "hcaptcha"] },
    ]);
  });

  it("refuses to build with no service state for a service", () => {
    expect(() => createPuzzleSolvers({ readKey: async () => KEY, states: new Map(), entries: [], models: { "claude-vision": new ScriptedModel([]), "openai-vision": new ScriptedModel([]) } })).toThrow(
      "no service state for claude-vision",
    );
  });

  it("is unusable with no key, and skips a kind it has no source for", async () => {
    const empty = setup({ key: null });
    expect(await empty.link("capsolver").usable(RECAPTCHA, empty.ctx)).toBe("no-key");
    const { link, ctx } = setup();
    expect(await link("capsolver").usable(hcaptchaChallenge(), ctx)).toBe("kind");
    expect(await link("claude-vision").usable({ ...RECAPTCHA, kind: "turnstile" }, ctx)).toBe("kind");
    expect(await link("capsolver").usable({ ...RECAPTCHA, options: { invisible: true } }, ctx)).toBe(true);
  });
});

describe("a reCAPTCHA grid try", () => {
  it("runs the grid driver with the vision source and rounds the summed token cost up", async () => {
    const { link, ctx, claude } = setup();
    claude.gridReplies.push(gridAnswer([2, 5]), gridAnswer([7]));
    driverAsks([ASK, { ...ASK, candidates: [2, 5] }]);

    expect(await link("claude-vision").attempt(RECAPTCHA, ctx)).toEqual({ outcome: "solved", costCents: 3, solverId: "claude-vision" });
    expect(claude.gridAsks.map((ask) => ask.candidates)).toEqual([ASK.candidates, [2, 5]]);
    expect(claude.keys).toEqual([KEY, KEY]);
    expect(driver).toHaveBeenCalledWith(RECAPTCHA, ctx, expect.anything(), expect.anything());
  });

  it("sends CapSolver's ReCaptchaV2Classification and rounds two asks of 0.04 cents up to 1 cent", async () => {
    const solution = { errorId: 0, status: "ready", solution: { type: "multi", objects: [0, 4], size: 3 } };
    const { http, sent } = fakeHttp({ "/createTask": [solution, solution] });
    const { link, ctx } = setup({ http });
    driverAsks([ASK, ASK]);

    expect(await link("capsolver").attempt(RECAPTCHA, ctx)).toEqual({ outcome: "solved", costCents: 1, solverId: "capsolver" });
    expect(sent).toHaveLength(2);
    expect(sent[0]!.body).toMatchObject({ clientKey: KEY, task: { type: "ReCaptchaV2Classification", question: "/m/015qff", image: ASK.picture } });
  });

  it("keeps the cost of a paid refusal and fails with model_refused", async () => {
    const { link, ctx, openai } = setup();
    openai.gridReplies.push({ status: "refused", usage: { inputTokens: 2000, outputTokens: 300 } });
    driverAsks([ASK]);
    expect(await link("openai-vision").attempt(RECAPTCHA, ctx)).toEqual({ outcome: "failed", errorCode: "model_refused", costCents: 2, solverId: "openai-vision" });
  });

  it("passes a driver error code through with the spent cost", async () => {
    const { link, ctx } = setup();
    driver.mockImplementation(async (_challenge, _ctx, _source, tally) => {
      tally.cents += 0.3;
      return "google_blocked";
    });
    expect(await link("claude-vision").attempt(RECAPTCHA, ctx)).toEqual({ outcome: "failed", errorCode: "google_blocked", costCents: 1, solverId: "claude-vision" });
  });

  it("throws StoppedTryError with the spent cost on a stop, and the bare reason when nothing was spent", async () => {
    for (const [spent, stoppedCost] of [
      [0.4, 1],
      [0, undefined],
    ] as const) {
      const controller = new AbortController();
      const { link, ctx: base } = setup();
      const ctx = { ...base, signal: controller.signal };
      driver.mockImplementation(async (_challenge, _ctx, _source, tally) => {
        tally.cents += spent;
        controller.abort(new Error("watcher stopped"));
        throw controller.signal.reason;
      });
      const error = await link("claude-vision")
        .attempt(RECAPTCHA, ctx)
        .catch((caught: unknown) => caught);
      if (stoppedCost === undefined) {
        expect(error).toMatchObject({ message: "watcher stopped" });
        continue;
      }
      expect(error).toBeInstanceOf(StoppedTryError);
      expect((error as StoppedTryError).costCents).toBe(stoppedCost);
      expect((error as StoppedTryError).reason).toMatchObject({ message: "watcher stopped" });
    }
  });
});

describe("the shared service state", () => {
  it("marks the service unavailable on a key error, so every entry of the service sees it, and redacts the key", async () => {
    const { http } = fakeHttp({ "/createTask": [keyError] });
    const { link, ctx, states, clock } = setup({ http });
    driverAsks([ASK]);

    expect(await link("capsolver").attempt(RECAPTCHA, ctx)).toEqual({ outcome: "failed", errorCode: "ERROR_KEY_DENIED_ACCESS", costCents: 0, solverId: "capsolver" });
    expect(states.get("capsolver")!.blocked(KEY, clock.now().getTime())).toBe(true);
    expect(link("capsolver").unavailableCode()).toBe("ERROR_KEY_DENIED_ACCESS");
    expect(await link("capsolver").usable(RECAPTCHA, ctx)).toBe("unavailable");
    expect(await link("2captcha").usable(RECAPTCHA, ctx)).toBe(true);
    expect(ctx.log.lines.join("\n")).not.toContain(KEY);
  });

  it("sees a mark that another entry of the service set", async () => {
    const { link, ctx, states, clock } = setup();
    states.get("2captcha")!.noteError("ERROR_ZERO_BALANCE", KEY, clock.now().getTime());
    expect(await link("2captcha").usable(hcaptchaChallenge(), ctx)).toBe("unavailable");
  });

  it("marks only this entry's kind on a refused task type", async () => {
    const refused = { errorId: 1, errorCode: "ERROR_TASK_NOT_SUPPORTED", errorDescription: "no GridTask" };
    const { http } = fakeHttp({ "/createTask": [refused] });
    const { link, ctx, states, clock } = setup({ http });
    driverAsks([ASK]);
    expect(await link("2captcha").attempt(RECAPTCHA, ctx)).toMatchObject({ outcome: "failed", errorCode: "ERROR_TASK_NOT_SUPPORTED" });
    expect(await link("2captcha").usable(RECAPTCHA, ctx)).toBe("kind");
    expect(await link("2captcha").usable(hcaptchaChallenge(), ctx)).toBe(true);
    expect(states.get("2captcha")!.blocked(KEY, clock.now().getTime())).toBe(false);
  });

  it("clears the mark on Test: getBalance for a provider, a model list for a vision service", async () => {
    const { http, sent } = fakeHttp({ "/getBalance": [{ errorId: 0, balance: 3.5 }] });
    const { link, states, clock, claude } = setup({ http });
    states.get("anticaptcha")!.noteError("ERROR_KEY_DENIED_ACCESS", KEY, clock.now().getTime());
    expect(await link("anticaptcha").testBalance()).toMatchObject({ amount: 3.5, currency: "USD" });
    expect(sent).toEqual([{ path: "/getBalance", body: { clientKey: KEY } }]);
    expect(link("anticaptcha").unavailableCode()).toBeNull();

    expect(await link("claude-vision").testBalance()).toBeNull();
    claude.listError = new ProviderError("ERROR_KEY_DENIED_ACCESS", `claude-vision: HTTP 401: ${KEY}`);
    const error = await link("claude-vision")
      .testBalance()
      .catch((caught: unknown) => caught);
    expect(error).toMatchObject({ code: "ERROR_KEY_DENIED_ACCESS" });
    expect((error as Error).message).not.toContain(KEY);
    expect(states.get("claude-vision")!.unavailableCode()).toBe("ERROR_KEY_DENIED_ACCESS");
  });
});

describe("an hCaptcha try with a coordinate service", () => {
  it("sends 2Captcha's CoordinatesTask, clicks the mapped point and the submit button, and rounds the cost up", async () => {
    // A ready createTask reply: the stepped clock would let the try's timer win over a getTaskResult poll.
    const { http, sent } = fakeHttp({ "/createTask": [{ errorId: 0, status: "ready", solution: { coordinates: [{ x: 50, y: 200 }] } }] });
    const { link, ctx, tab } = setup({ http });
    tab.onClick = (point) => {
      if (point.x < 570) return;
      tab.filled = true;
      tab.challengeShown = false;
    };

    expect(await link("2captcha").attempt(hcaptchaChallenge(), ctx)).toEqual({ outcome: "solved", costCents: 1, solverId: "2captcha" });
    expect(sent[0]!.body).toMatchObject({ clientKey: KEY, task: { type: "CoordinatesTask", body: "shot-1", comment: POINTS_INSTRUCTION } });
    const clicks = tab.clicks();
    expect(clicks[0]).toEqual({ x: 150, y: 200 });
    expect(clicks).toHaveLength(2);
    expect(Math.abs(clicks[1]!.x - 580)).toBeLessThanOrEqual(4);
    expect(Math.abs(clicks[1]!.y - 522)).toBeLessThanOrEqual(4);
  });

  it("runs the vision two-shot driver for claude-vision", async () => {
    const { link, ctx, claude, tab } = setup();
    // The scripted model has no hCaptcha reply, so its one ask throws after the two shots.
    expect(await link("claude-vision").attempt(hcaptchaChallenge(), ctx)).toEqual({ outcome: "failed", errorCode: "solver_error", costCents: 0, solverId: "claude-vision" });
    expect(claude.requests).toHaveLength(1);
    expect(tab.screenshots()).toHaveLength(2);
  });
});
