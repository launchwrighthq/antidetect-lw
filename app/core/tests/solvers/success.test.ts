// The success checks of spec 2.8 and their timings: a 10 s window per check,
// and a 2 s settle before a Turnstile or reCAPTCHA token passes.

import { describe, expect, it } from "vitest";
import { RECAPTCHA_SETTLE_MS, SUCCESS_WINDOW_MS, TURNSTILE_SETTLE_MS, checkSuccess } from "../../src/solvers/solve/success.ts";
import { challengeOf, ScriptedTab, solverContext } from "./support/solvePage.ts";

const PAGE = "https://shop.example/login";
const ANCHOR = "https://www.google.com/recaptcha/api2/anchor?k=6LeIxAcTAAAAAJcZVRqyHh71UMIEGNQ_MXjiZKhI";

function turnstileTab(value: string): ScriptedTab {
  const tab = new ScriptedTab(`<div class="cf-turnstile"><input type="hidden" name="cf-turnstile-response" value="${value}"></div>`, PAGE);
  tab.addFrame({ frameId: "f2", url: "https://challenges.cloudflare.com/turnstile/if/ov2/normal", visible: true, box: { x: 0, y: 0, width: 300, height: 65 } });
  return tab;
}

describe("Turnstile success check", () => {
  it("passes a filled field with no error only after the settle time", async () => {
    const ctx = solverContext(turnstileTab("token"));
    expect(await checkSuccess(challengeOf("turnstile", PAGE, { frameId: "f2" }), ctx)).toBe(true);
    expect(ctx.clock.elapsedMs()).toBeGreaterThanOrEqual(TURNSTILE_SETTLE_MS);
    expect(ctx.clock.elapsedMs()).toBeLessThan(SUCCESS_WINDOW_MS);
  });

  it("fails an empty field at the end of the window", async () => {
    const ctx = solverContext(turnstileTab(""));
    expect(await checkSuccess(challengeOf("turnstile", PAGE, { frameId: "f2" }), ctx)).toBe(false);
    expect(ctx.clock.elapsedMs()).toBe(SUCCESS_WINDOW_MS);
  });

  it("counts a navigation after the check starts as a pass", async () => {
    const tab = turnstileTab("");
    let reads = 0;
    tab.onRead = () => {
      reads += 1;
      if (reads === 3) tab.navigate("https://shop.example/account");
    };
    expect(await checkSuccess(challengeOf("turnstile", PAGE, { frameId: "f2" }), solverContext(tab))).toBe(true);
  });
});

describe("reCAPTCHA success check", () => {
  function recaptchaTab(checked: boolean, token = ""): ScriptedTab {
    const tab = new ScriptedTab(`<textarea name='g-recaptcha-response'>${token}</textarea>`, PAGE);
    tab.addFrame({ frameId: "f2", url: ANCHOR, visible: true, box: { x: 0, y: 0, width: 304, height: 78 } }, `<span id="recaptcha-anchor" aria-checked="${checked}"></span>`);
    return tab;
  }

  it("passes at once when the anchor shows the checked state", async () => {
    const ctx = solverContext(recaptchaTab(true));
    expect(await checkSuccess(challengeOf("recaptcha-v2", PAGE, { frameId: "f2" }), ctx)).toBe(true);
    expect(ctx.clock.elapsedMs()).toBe(0);
  });

  it("passes a delivered token that stays in the field with no image grid, after the settle time", async () => {
    const ctx = solverContext(recaptchaTab(false, "token"));
    expect(await checkSuccess(challengeOf("recaptcha-v2", PAGE, { frameId: "f2" }), ctx)).toBe(true);
    expect(ctx.clock.elapsedMs()).toBeGreaterThanOrEqual(RECAPTCHA_SETTLE_MS);
  });

  it("fails after 10 s with an unchecked anchor, an empty field and no navigation", async () => {
    const ctx = solverContext(recaptchaTab(false));
    expect(await checkSuccess(challengeOf("recaptcha-v2", PAGE, { frameId: "f2" }), ctx)).toBe(false);
    expect(ctx.clock.elapsedMs()).toBe(SUCCESS_WINDOW_MS);
  });
});

describe("Cloudflare challenge page and image checks", () => {
  it("fails a page that keeps the challenge title for 10 s", async () => {
    const ctx = solverContext(new ScriptedTab("<title>Just a moment...</title>", "https://www.shop.example/"));
    expect(await checkSuccess(challengeOf("cloudflare-challenge", "https://www.shop.example/"), ctx)).toBe(false);
    expect(ctx.clock.elapsedMs()).toBe(SUCCESS_WINDOW_MS);
  });

  it("reads a challenge URL that only gained __cf_chl_ parameters as still on the challenge", async () => {
    const tab = new ScriptedTab("<title>Just a moment...</title>", "https://www.shop.example/?__cf_chl_tk=abc");
    expect(await checkSuccess(challengeOf("cloudflare-challenge", "https://www.shop.example/"), solverContext(tab))).toBe(false);
  });

  it("passes an image challenge whose image is gone", async () => {
    const tab = new ScriptedTab("<form><p>Thanks</p></form>", "https://www.instagram.com/challenge/");
    const challenge = challengeOf("image-text", "https://www.instagram.com/challenge/", { box: { x: 20, y: 100, width: 200, height: 70 } });
    expect(await checkSuccess(challenge, solverContext(tab))).toBe(true);
  });

  it("throws for a kind with no check", async () => {
    await expect(checkSuccess(challengeOf("geetest", PAGE), solverContext(new ScriptedTab("", PAGE)))).rejects.toMatchObject({ code: "kind_not_deliverable" });
  });
});
