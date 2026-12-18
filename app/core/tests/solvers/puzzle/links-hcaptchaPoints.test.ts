// The hCaptcha coordinate round (captcha puzzle mode spec 2.6, D7; 3.3 row
// "hCaptcha coordinates") against the fake hCaptcha tab and a scripted source.

import { describe, expect, it } from "vitest";
import { driveHcaptchaPoints, POINTS_INSTRUCTION, SUBMIT_BUTTON_SCRIPT } from "../../../src/solvers/puzzle/hcaptchaPoints.ts";
import type { PointAnswerSource, PointAsk, PointReply } from "../../../src/solvers/puzzle/types.ts";
import { FakeHcaptchaTab, hcaptchaChallenge, PAGE, steppedClock, visionContext, type Point } from "../vision/fakeHcaptcha.ts";

class ScriptedPoints implements PointAnswerSource {
  readonly asks: PointAsk[] = [];

  constructor(private readonly replies: Array<PointReply | (() => Promise<PointReply>)>) {}

  async answerPoints(ask: PointAsk): Promise<PointReply> {
    this.asks.push(ask);
    const reply = this.replies.shift();
    if (reply === undefined) throw new Error("the scripted source has no reply left");
    return typeof reply === "function" ? reply() : reply;
  }
}

// The fake frame sits at page (100, -18); its submit box (440, 520, 80, 40) has the center (480, 540).
const SUBMIT_PAGE: Point = { x: 580, y: 522 };

function nearSubmit(point: Point | undefined): boolean {
  return point !== undefined && Math.abs(point.x - SUBMIT_PAGE.x) <= 4 && Math.abs(point.y - SUBMIT_PAGE.y) <= 4;
}

function setup(replies: ConstructorParameters<typeof ScriptedPoints>[0]) {
  const clock = steppedClock();
  const tab = new FakeHcaptchaTab(clock);
  const ctx = visionContext(tab, clock);
  return { clock, tab, ctx, source: new ScriptedPoints(replies), tally: { cents: 0 } };
}

describe("the hCaptcha coordinate round", () => {
  it("shoots the frame once, clicks each mapped point, then the read submit button, and solves", async () => {
    const { tab, ctx, source, tally } = setup([{ points: [{ x: 50, y: 200 }, { x: 300, y: 410 }], costCents: 0.11 }]);
    tab.onClick = (point) => {
      if (!nearSubmit(point)) return;
      tab.filled = true;
      tab.challengeShown = false;
    };

    expect(await driveHcaptchaPoints(hcaptchaChallenge(), ctx, source, tally)).toBeUndefined();

    expect(tab.screenshots()).toHaveLength(1);
    expect(source.asks).toEqual([{ picture: "shot-1", width: 520, height: 552, instruction: POINTS_INSTRUCTION, pageUrl: PAGE }]);
    const clicks = tab.clicks();
    expect(clicks.slice(0, 2)).toEqual([
      { x: 150, y: 200 },
      { x: 400, y: 410 },
    ]);
    expect(clicks).toHaveLength(3);
    expect(nearSubmit(clicks[2])).toBe(true);
    expect(tab.calls).toContainEqual({ method: "evaluate", frameId: "c1" });
    expect(tally.cents).toBe(0.11);
  });

  it("uses the comment of 2.6", () => {
    expect(POINTS_INSTRUCTION).toBe("Follow the instruction at the top of the image. Click each object it asks for.");
    expect(SUBMIT_BUTTON_SCRIPT).toContain(".button-submit");
  });

  it("fails with no_submit_button when the frame has no submit button, with no click", async () => {
    const { tab, ctx, source, tally } = setup([{ points: [{ x: 50, y: 200 }], costCents: 0.11 }]);
    tab.submitBox = null;
    expect(await driveHcaptchaPoints(hcaptchaChallenge(), ctx, source, tally)).toBe("no_submit_button");
    expect(tab.clicks()).toEqual([]);
    expect(tally.cents).toBe(0.11);
  });

  it("fails with bad_answer for an answer with no point or a point outside the picture", async () => {
    for (const points of [[], [{ x: 521, y: 10 }]]) {
      const { tab, ctx, source, tally } = setup([{ points, costCents: 0.11 }]);
      expect(await driveHcaptchaPoints(hcaptchaChallenge(), ctx, source, tally)).toBe("bad_answer");
      expect(tab.clicks()).toEqual([]);
    }
  });

  it("runs a next round while the frame stays, and stops after 6 rounds", async () => {
    const replies = Array.from({ length: 6 }, () => ({ points: [{ x: 50, y: 200 }], costCents: 0.11 }));
    const { ctx, source, tally } = setup(replies);
    expect(await driveHcaptchaPoints(hcaptchaChallenge(), ctx, source, tally)).toBe("too_many_rounds");
    expect(source.asks).toHaveLength(6);
    expect(tally.cents).toBeCloseTo(0.66);
  });

  it("gives answer_timeout when the source answers past the try's answer timeout", async () => {
    const { clock, ctx, tab, tally } = setup([]);
    const source: PointAnswerSource = {
      answerPoints: (_ask, askCtx) =>
        new Promise<PointReply>((_, reject) => {
          askCtx.signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
        }),
    };
    expect(await driveHcaptchaPoints(hcaptchaChallenge(), ctx, source, tally)).toBe("answer_timeout");
    expect(clock.elapsedMs()).toBe(ctx.settings.answerTimeoutSeconds * 1000);
    expect(tab.clicks()).toEqual([]);
  });
});
