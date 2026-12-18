// The round driver and the vision chain links (vision captcha solver spec 2.4,
// 2.5, 2.8, 3.3 rows "Round driver", "Drag", "Bad answer", "Refusal and
// timeout" and "Cost") against a fake hCaptcha tab and a scripted model.

import { describe, expect, it } from "vitest";
import { StoppedTryError } from "../../../src/solvers/chain.ts";
import { ProviderError } from "../../../src/solvers/providers/providerErrors.ts";
import { driveHcaptcha, VISION_TIMING } from "../../../src/solvers/vision/roundDriver.ts";
import type { VisionReply } from "../../../src/solvers/vision/visionModel.ts";
import { answerReply, CHECKBOX_URL, visionLinks, FakeHcaptchaTab, hcaptchaChallenge, ScriptedModel, steppedClock, TAB, visionContext, type Point } from "./fakeHcaptcha.ts";

const KEY = "sk-ant-test-key-0123456789"; // fake key: publish-audit: allow, gitleaks:allow
const SUBMIT_PAGE: Point = { x: 580, y: 530 };

function setup(replies: ConstructorParameters<typeof ScriptedModel>[0]) {
  const clock = steppedClock();
  const tab = new FakeHcaptchaTab(clock);
  const model = new ScriptedModel(replies);
  const ctx = visionContext(tab, clock);
  const [claude] = visionLinks(async (id) => (id === "claude-vision" ? KEY : null), { "claude-vision": model, "openai-vision": new ScriptedModel([]) });
  return { clock, tab, model, ctx, claude: claude! };
}

// The token fills after the given count of submit clicks; hCaptcha then closes its frame.
function solveAfterSubmits(tab: FakeHcaptchaTab, submits: number): void {
  let seen = 0;
  tab.onClick = (point) => {
    if (point.x !== SUBMIT_PAGE.x || point.y !== SUBMIT_PAGE.y) return;
    seen += 1;
    if (seen < submits) return;
    tab.filled = true;
    tab.challengeShown = false;
  };
}

const click = (x: number, y: number) => ({ type: "click" as const, x, y, toX: null, toY: null });

describe("the vision chain links", () => {
  it("are paid puzzle links for reCAPTCHA v2 and hCaptcha in the order claude-vision, openai-vision", () => {
    const links = visionLinks(async () => null, { "claude-vision": new ScriptedModel([]), "openai-vision": new ScriptedModel([]) });
    expect(links.map((link) => ({ id: link.id, mode: link.mode, paid: link.paid, kinds: link.kinds }))).toEqual([
      { id: "claude-vision", mode: "puzzle", paid: true, kinds: ["recaptcha-v2", "hcaptcha"] },
      { id: "openai-vision", mode: "puzzle", paid: true, kinds: ["recaptcha-v2", "hcaptcha"] },
    ]);
  });

  it("is unusable with no key and takes no other kind", async () => {
    const { claude, ctx } = setup([]);
    const [, openai] = visionLinks(async () => null, { "claude-vision": new ScriptedModel([]), "openai-vision": new ScriptedModel([]) });
    expect(await openai!.usable(hcaptchaChallenge(), ctx)).toBe("no-key");
    expect(await claude.usable(hcaptchaChallenge({ kind: "turnstile" }), ctx)).toBe("kind");
    expect(await claude.usable(hcaptchaChallenge(), ctx)).toBe(true);
  });
});

describe("the round driver", () => {
  it("solves a two-round challenge with clicks at frame x + image x and clipped y, then the submit point", async () => {
    const { tab, model, ctx, claude } = setup([answerReply({ actions: [click(50, 200)] }), answerReply({ actions: [click(60, 210)] })]);
    solveAfterSubmits(tab, 2);

    const attempt = await claude.attempt(hcaptchaChallenge(), ctx);

    expect(attempt).toEqual({ outcome: "solved", costCents: 3, solverId: "claude-vision" });
    expect(tab.clicks()).toEqual([{ x: 150, y: 200 }, SUBMIT_PAGE, { x: 160, y: 210 }, SUBMIT_PAGE]);
    expect(model.requests).toHaveLength(2);
    expect(model.requests[0]).toMatchObject({ shotA: "shot-1", shotB: "shot-2", width: 520, height: 552 });
    expect(model.keys).toEqual([KEY, KEY]);
    const shots = tab.screenshots();
    expect(shots).toHaveLength(4);
    expect(shots[0]!.params).toEqual({ frameId: "c1", tab: TAB });
    expect(shots[1]!.atMs - shots[0]!.atMs).toBe(VISION_TIMING.shotGapMs);
    expect(shots[3]!.atMs - shots[2]!.atMs).toBe(VISION_TIMING.shotGapMs);
  });

  it("logs one line per round with the prompt, the action count and the model time, and never the key or an image", async () => {
    const { tab, ctx, claude } = setup([answerReply({ prompt: "Click every bird", actions: [click(50, 200), click(70, 220)] })]);
    solveAfterSubmits(tab, 1);
    await claude.attempt(hcaptchaChallenge(), ctx);
    const rounds = ctx.log.lines.filter((line) => line.includes("round"));
    expect(rounds).toEqual(['claude-vision: login.example.com round 1: prompt "Click every bird", 2 actions, model 0 ms']);
    expect(ctx.log.lines.join("\n")).not.toContain(KEY);
    expect(ctx.log.lines.join("\n")).not.toContain("shot-");
  });

  it("calls dragBetween with both mapped points for a drag answer", async () => {
    const { tab, ctx, claude } = setup([answerReply({ actions: [{ type: "drag", x: 40, y: 300, toX: 400, toY: 120 }] })]);
    solveAfterSubmits(tab, 1);
    const attempt = await claude.attempt(hcaptchaChallenge(), ctx);
    expect(attempt.outcome).toBe("solved");
    expect(tab.drags()).toEqual([{ from: { x: 140, y: 300 }, to: { x: 500, y: 120 } }]);
    expect(tab.clicks()).toEqual([SUBMIT_PAGE]);
  });

  it("clicks only the submit point on a skip answer and counts it as a round", async () => {
    const { tab, ctx, claude, model } = setup([answerReply({ skip: true, actions: [click(50, 200)] }), answerReply({ actions: [click(60, 210)] })]);
    solveAfterSubmits(tab, 2);
    expect((await claude.attempt(hcaptchaChallenge(), ctx)).outcome).toBe("solved");
    expect(tab.clicks()).toEqual([SUBMIT_PAGE, { x: 160, y: 210 }, SUBMIT_PAGE]);
    expect(model.requests).toHaveLength(2);
  });

  it("fails the round with bad_answer for a point outside the image or a drag with no target", async () => {
    for (const answer of [answerReply({ actions: [click(521, 10)] }), answerReply({ actions: [{ type: "drag", x: 40, y: 300, toX: null, toY: null }] }), answerReply({ submit: { x: 10, y: 553 } })]) {
      const { tab, ctx, claude } = setup([answer]);
      const attempt = await claude.attempt(hcaptchaChallenge(), ctx);
      expect(attempt).toEqual({ outcome: "failed", errorCode: "bad_answer", costCents: 2, solverId: "claude-vision" });
      expect(tab.clicks()).toEqual([]);
    }
  });

  it("fails with bad_answer when the model text is not the schema", async () => {
    const { ctx, claude } = setup([{ status: "malformed", usage: { inputTokens: 10, outputTokens: 5 } }]);
    expect(await claude.attempt(hcaptchaChallenge(), ctx)).toMatchObject({ outcome: "failed", errorCode: "bad_answer" });
  });

  it("fails with model_refused on a refusal", async () => {
    const { tab, ctx, claude } = setup([{ status: "refused", usage: { inputTokens: 2000, outputTokens: 0 } }]);
    const attempt = await claude.attempt(hcaptchaChallenge(), ctx);
    expect(attempt).toEqual({ outcome: "failed", errorCode: "model_refused", costCents: 1, solverId: "claude-vision" });
    expect(tab.clicks()).toEqual([]);
  });

  it("gives answer_timeout for a model call past 30 s and aborts the call", async () => {
    let aborted = false;
    const hang = (signal: AbortSignal) =>
      new Promise<VisionReply>((_, reject) => {
        signal.addEventListener("abort", () => {
          aborted = true;
          reject(new DOMException("aborted", "AbortError"));
        });
      });
    const { clock, ctx, claude, tab } = setup([hang]);
    const attempt = await claude.attempt(hcaptchaChallenge(), ctx);
    expect(attempt).toEqual({ outcome: "failed", errorCode: "answer_timeout", costCents: 0, solverId: "claude-vision" });
    expect(aborted).toBe(true);
    expect(clock.elapsedMs()).toBe(VISION_TIMING.settleMs + VISION_TIMING.shotGapMs + 30_000);
    expect(tab.clicks()).toEqual([]);
  });

  it("fails with check_failed when the frame closes with an empty field", async () => {
    const { tab, ctx, claude } = setup([answerReply({ actions: [click(50, 200)] })]);
    tab.onClick = () => {
      tab.challengeShown = false;
    };
    expect(await claude.attempt(hcaptchaChallenge(), ctx)).toMatchObject({ outcome: "failed", errorCode: "check_failed" });
  });

  it("counts a page that navigates after the submit as solved, with an empty field", async () => {
    const { tab, ctx, claude } = setup([answerReply({ actions: [click(50, 200)] })]);
    tab.onClick = () => {
      tab.challengeShown = false;
      tab.navigationCount += 1;
      tab.url = "https://login.example.com/oauth/callback?code=abc";
    };
    expect(await claude.attempt(hcaptchaChallenge(), ctx)).toMatchObject({ outcome: "solved" });
  });

  it("counts a page that leaves 4 s after the frame closed with an empty field as solved", async () => {
    const { tab, ctx, claude, clock } = setup([answerReply({ actions: [click(50, 200)] })]);
    tab.onClick = () => {
      tab.challengeShown = false;
      tab.leave = { atMs: clock.now().getTime() + 4_000, url: "http://localhost:54545/callback?code=abc" };
    };
    expect(await claude.attempt(hcaptchaChallenge(), ctx)).toMatchObject({ outcome: "solved" });
  });

  it("stops after 6 rounds with too_many_rounds", async () => {
    const replies = Array.from({ length: 6 }, () => answerReply({ actions: [click(50, 200)] }));
    const { ctx, claude, model } = setup(replies);
    expect(await claude.attempt(hcaptchaChallenge(), ctx)).toEqual({ outcome: "failed", errorCode: "too_many_rounds", costCents: 9, solverId: "claude-vision" });
    expect(model.requests).toHaveLength(6);
  });

  it("maps image pixels of a 2x shot to CSS page points by the scale", async () => {
    const { tab, ctx, claude, model } = setup([answerReply({ actions: [click(100, 400), { type: "drag", x: 80, y: 600, toX: 800, toY: 240 }], submit: { x: 960, y: 1060 } })]);
    tab.pixelRatio = 2;
    solveAfterSubmits(tab, 1);
    expect((await claude.attempt(hcaptchaChallenge(), ctx)).outcome).toBe("solved");
    expect(model.requests[0]).toMatchObject({ width: 1040, height: 1104 });
    expect(tab.clicks()).toEqual([{ x: 150, y: 200 }, SUBMIT_PAGE]);
    expect(tab.drags()).toEqual([{ from: { x: 140, y: 300 }, to: { x: 500, y: 120 } }]);
  });

  it("clips x at the viewport's left edge as well as y at its top", async () => {
    const { tab, ctx, claude } = setup([answerReply({ actions: [click(10, 200)], submit: { x: 400, y: 530 } })]);
    tab.challengeBox = { x: -40, y: -18, width: 520, height: 570 };
    tab.onClick = (point) => {
      if (point.x !== 400) return;
      tab.filled = true;
      tab.challengeShown = false;
    };
    expect((await claude.attempt(hcaptchaChallenge(), ctx)).outcome).toBe("solved");
    expect(tab.clicks()).toEqual([{ x: 10, y: 200 }, { x: 400, y: 530 }]);
  });

  it("fails with out_of_viewport when no part of the frame is inside the viewport, with no shot", async () => {
    const { tab, ctx, claude, model } = setup([]);
    tab.challengeBox = { x: 100, y: 900, width: 520, height: 570 };
    expect(await claude.attempt(hcaptchaChallenge(), ctx)).toMatchObject({ outcome: "failed", errorCode: "out_of_viewport" });
    expect(tab.screenshots()).toEqual([]);
    expect(model.requests).toEqual([]);
  });

  it("fails a point below the clipped shot with bad_answer", async () => {
    const { tab, ctx, claude, model } = setup([answerReply({ submit: { x: 480, y: 540 } })]);
    tab.challengeBox = { x: 100, y: 300, width: 520, height: 570 };
    expect(await claude.attempt(hcaptchaChallenge(), ctx)).toMatchObject({ outcome: "failed", errorCode: "bad_answer" });
    expect(model.requests[0]).toMatchObject({ width: 520, height: 500 });
    expect(tab.clicks()).toEqual([]);
  });

  it("clicks a visible checkbox when no challenge frame shows, and a token then ends the try with no model call", async () => {
    const { tab, ctx, model } = setup([]);
    tab.challengeShown = false;
    tab.widget = { ...tab.widget, url: CHECKBOX_URL, visible: true };
    tab.onClick = () => {
      tab.filled = true;
    };
    const challenge = hcaptchaChallenge({ options: {} });
    expect(await driveHcaptcha(challenge, ctx, { solverId: "claude-vision", model, key: KEY }, { cents: 0 })).toBeUndefined();
    const [point] = tab.clicks();
    expect(Math.abs(point!.x - (20 + 30))).toBeLessThanOrEqual(4);
    expect(Math.abs(point!.y - (300 + 39))).toBeLessThanOrEqual(4);
    expect(model.requests).toEqual([]);
  });

  it("fails an invisible widget with no challenge frame as no_challenge_frame, with no click", async () => {
    const { tab, ctx, claude } = setup([]);
    tab.challengeShown = false;
    expect(await claude.attempt(hcaptchaChallenge(), ctx)).toMatchObject({ outcome: "failed", errorCode: "no_challenge_frame" });
    expect(tab.clicks()).toEqual([]);
  });
});

// Aborts the try's signal while the given screenshot runs.
function stopOnShot(tab: FakeHcaptchaTab, ctx: ReturnType<typeof visionContext>, shot: number, controller: AbortController): void {
  const client = ctx.automation as unknown as { screenshot(params: unknown): Promise<unknown> };
  const shoot = client.screenshot.bind(client);
  client.screenshot = async (params) => {
    const done = await shoot(params);
    if (tab.screenshots().length === shot) controller.abort(new Error("watcher stopped"));
    return done;
  };
}

describe("a stop during a try", () => {
  it("starts no model call when the stop comes during screenshot B", async () => {
    const controller = new AbortController();
    const clock = steppedClock();
    const tab = new FakeHcaptchaTab(clock);
    const model = new ScriptedModel([answerReply({ actions: [click(50, 200)] })]);
    const ctx = visionContext(tab, clock, { signal: controller.signal });
    stopOnShot(tab, ctx, 2, controller);
    const [claude] = visionLinks(async () => KEY, { "claude-vision": model, "openai-vision": new ScriptedModel([]) });
    await expect(claude!.attempt(hcaptchaChallenge(), ctx)).rejects.toThrow("watcher stopped");
    expect(model.requests).toEqual([]);
  });

  it("throws StoppedTryError with the cost of the earlier rounds", async () => {
    const controller = new AbortController();
    const clock = steppedClock();
    const tab = new FakeHcaptchaTab(clock);
    const model = new ScriptedModel([answerReply({ actions: [click(50, 200)] }), answerReply({ actions: [click(50, 200)] })]);
    const ctx = visionContext(tab, clock, { signal: controller.signal });
    stopOnShot(tab, ctx, 4, controller);
    const [claude] = visionLinks(async () => KEY, { "claude-vision": model, "openai-vision": new ScriptedModel([]) });
    const error = await claude!.attempt(hcaptchaChallenge(), ctx).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(StoppedTryError);
    expect((error as StoppedTryError).costCents).toBe(2);
    expect((error as StoppedTryError).reason).toMatchObject({ message: "watcher stopped" });
    expect(model.requests).toHaveLength(1);
  });
});

describe("cost and vendor errors", () => {
  it("keeps the cost of earlier rounds when a later round throws, as solver_error", async () => {
    const { ctx, claude } = setup([
      answerReply({ actions: [click(50, 200)] }),
      async () => {
        throw new Error(`the SDK broke with key ${KEY}`);
      },
    ]);
    expect(await claude.attempt(hcaptchaChallenge(), ctx)).toEqual({ outcome: "failed", errorCode: "solver_error", costCents: 2, solverId: "claude-vision" });
    expect(ctx.log.lines.join("\n")).toContain("the SDK broke");
    expect(ctx.log.lines.join("\n")).not.toContain(KEY);
  });

  it("records costCents 2 for 2,000 input and 300 output tokens at the Claude price", async () => {
    const { tab, ctx, claude } = setup([answerReply({ actions: [click(50, 200)] }, { inputTokens: 2000, outputTokens: 300 })]);
    solveAfterSubmits(tab, 1);
    expect(await claude.attempt(hcaptchaChallenge(), ctx)).toEqual({ outcome: "solved", costCents: 2, solverId: "claude-vision" });
  });

  it("marks the solver unavailable on a key error until the key changes, and redacts the key in the log", async () => {
    let key = KEY;
    const model = new ScriptedModel([
      async () => {
        throw new ProviderError("ERROR_KEY_DENIED_ACCESS", `claude-vision: HTTP 401: bad key ${KEY}`);
      },
    ]);
    const clock = steppedClock();
    const ctx = visionContext(new FakeHcaptchaTab(clock), clock);
    const [claude] = visionLinks(async () => key, { "claude-vision": model, "openai-vision": new ScriptedModel([]) });
    expect(await claude!.attempt(hcaptchaChallenge(), ctx)).toEqual({ outcome: "failed", errorCode: "ERROR_KEY_DENIED_ACCESS", costCents: 0, solverId: "claude-vision" });
    expect(claude!.unavailableCode()).toBe("ERROR_KEY_DENIED_ACCESS");
    expect(await claude!.usable(hcaptchaChallenge(), ctx)).toBe("unavailable");
    expect(ctx.log.lines.join("\n")).not.toContain(KEY);
    key = "sk-ant-new-key";
    expect(await claude!.usable(hcaptchaChallenge(), ctx)).toBe(true);
  });

  it("answers Test with null on a working key and throws ERROR_KEY_DENIED_ACCESS on a refused one", async () => {
    const model = new ScriptedModel([]);
    const [claude] = visionLinks(async () => KEY, { "claude-vision": model, "openai-vision": new ScriptedModel([]) });
    expect(await claude!.testBalance()).toBeNull();
    model.listError = new ProviderError("ERROR_KEY_DENIED_ACCESS", `claude-vision: HTTP 401: ${KEY}`);
    const error = await claude!.testBalance().catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ProviderError);
    expect((error as ProviderError).code).toBe("ERROR_KEY_DENIED_ACCESS");
    expect((error as ProviderError).message).not.toContain(KEY);
    expect(claude!.unavailableCode()).toBe("ERROR_KEY_DENIED_ACCESS");
  });
});
