// The built-in solver (spec 2.6, D4): the Turnstile wait and click, the
// Cloudflare challenge page, and the reCAPTCHA v2 checkbox with its image grid
// failure ("Built-in on reCAPTCHA" of 3.3).

import { describe, expect, it } from "vitest";
import { EngineCallError } from "@antidetect/engine-host";
import { BUILTIN_TIMING, createBuiltinSolver } from "../../src/solvers/solve/builtin.ts";
import { challengeOf, ScriptedTab, solverContext, type Point } from "./support/solvePage.ts";

const PAGE = "https://shop.example/login";
const TURNSTILE_FRAME = "https://challenges.cloudflare.com/cdn-cgi/challenge-platform/turnstile/if/ov2/av0/normal";
const TURNSTILE_BOX = { x: 16, y: 296, width: 300, height: 65 };
const ANCHOR = "https://www.google.com/recaptcha/api2/anchor?k=6LeIxAcTAAAAAJcZVRqyHh71UMIEGNQ_MXjiZKhI&size=normal";
const ANCHOR_BOX = { x: 10, y: 50, width: 304, height: 78 };

const solver = createBuiltinSolver();

function turnstileTab(value = ""): ScriptedTab {
  const tab = new ScriptedTab(`<div class="cf-turnstile"><input type="hidden" name="cf-turnstile-response" value="${value}"></div>`, PAGE);
  tab.addFrame({ frameId: "f2", url: TURNSTILE_FRAME, visible: true, box: TURNSTILE_BOX });
  return tab;
}

const fillTurnstile = (tab: ScriptedTab) => () => void tab.read(`document.querySelector('[name="cf-turnstile-response"]').value = "passed"`);

function expectInside(point: Point | undefined, x: number, y: number, jitter: number): void {
  expect(point).toBeDefined();
  expect(Math.abs(point!.x - x)).toBeLessThanOrEqual(jitter);
  expect(Math.abs(point!.y - y)).toBeLessThanOrEqual(jitter);
}

describe("built-in solver surface", () => {
  it("is free and takes Turnstile, the challenge page and the reCAPTCHA checkbox only", async () => {
    expect(solver).toMatchObject({ id: "builtin", paid: false, kinds: ["turnstile", "cloudflare-challenge", "recaptcha-v2"] });
    const ctx = solverContext(turnstileTab());
    expect(await solver.usable(challengeOf("turnstile", PAGE), ctx)).toBe(true);
    expect(await solver.usable(challengeOf("recaptcha-v2", PAGE), ctx)).toBe(true);
    expect(await solver.usable(challengeOf("recaptcha-v2", PAGE, { options: { invisible: true } }), ctx)).toBe("kind");
    expect(await solver.usable(challengeOf("arkose", PAGE), ctx)).toBe("kind");
    expect(await solver.usable(challengeOf("image-text", PAGE), ctx)).toBe("kind");
  });
});

describe("built-in solver on Turnstile", () => {
  it("passes a widget that fills its field alone, with no click", async () => {
    const tab = turnstileTab("auto-token");
    const attempt = await solver.attempt(challengeOf("turnstile", PAGE, { frameId: "f2" }), solverContext(tab));
    expect(attempt).toEqual({ outcome: "solved", solverId: "builtin", costCents: 0 });
    expect(tab.clicks()).toEqual([]);
  });

  it("waits 8 s, then clicks once 28 px from the frame's left edge after a mouse move", async () => {
    const tab = turnstileTab();
    tab.onClick = fillTurnstile(tab);
    const ctx = solverContext(tab);
    const attempt = await solver.attempt(challengeOf("turnstile", PAGE, { frameId: "f2" }), ctx);
    expect(attempt.outcome).toBe("solved");
    expect(ctx.clock.elapsedMs()).toBe(BUILTIN_TIMING.turnstileSettleMs);
    expect(tab.clicks()).toHaveLength(1);
    expectInside(tab.clicks()[0], TURNSTILE_BOX.x + 28, TURNSTILE_BOX.y + TURNSTILE_BOX.height / 2, 4);
    const pointer = tab.calls.filter((call) => call.method === "mouseMove" || call.method === "clickAt").map((call) => call.method);
    expect(pointer).toEqual(["mouseMove", "clickAt"]);
  });

  it("fails with check_failed when the field stays empty 20 s after the click", async () => {
    const tab = turnstileTab();
    const ctx = solverContext(tab);
    const attempt = await solver.attempt(challengeOf("turnstile", PAGE, { frameId: "f2" }), ctx);
    expect(attempt).toEqual({ outcome: "failed", errorCode: "check_failed", solverId: "builtin", costCents: 0 });
    expect(tab.clicks()).toHaveLength(1);
    expect(ctx.clock.elapsedMs()).toBe(BUILTIN_TIMING.turnstileSettleMs + BUILTIN_TIMING.turnstileCheckMs);
  });

  it("fails with widget_not_found and no click when the widget frame is off screen", async () => {
    const tab = turnstileTab();
    tab.childFrames[0]!.visible = false;
    tab.childFrames[0]!.box = { ...TURNSTILE_BOX, y: -2000 };
    const attempt = await solver.attempt(challengeOf("turnstile", PAGE, { frameId: "f2" }), solverContext(tab));
    expect(attempt).toMatchObject({ outcome: "failed", errorCode: "widget_not_found" });
    expect(tab.clicks()).toEqual([]);
  });

  it("clicks a Turnstile frame that the engine calls not visible but whose box is on screen, as in a closed shadow root", async () => {
    const tab = turnstileTab();
    tab.childFrames[0]!.visible = false;
    await solver.attempt(challengeOf("turnstile", PAGE, { frameId: "f2" }), solverContext(tab));
    expect(tab.clicks()).toHaveLength(1);
  });

  it("turns an engine refusal into a failed try with the engine code", async () => {
    const tab = turnstileTab();
    tab.onClick = () => {
      throw new EngineCallError("out_of_viewport", "point (44, 328) is outside the viewport");
    };
    const ctx = solverContext(tab);
    const attempt = await solver.attempt(challengeOf("turnstile", PAGE, { frameId: "f2" }), ctx);
    expect(attempt).toMatchObject({ outcome: "failed", errorCode: "out_of_viewport" });
    expect(ctx.log.lines.join("\n")).toContain("out_of_viewport");
  });

  it("stops when the signal aborts", async () => {
    const controller = new AbortController();
    controller.abort(new Error("watcher stopped"));
    await expect(solver.attempt(challengeOf("turnstile", PAGE, { frameId: "f2" }), solverContext(turnstileTab(), { signal: controller.signal }))).rejects.toThrow("watcher stopped");
  });
});

describe("built-in solver readies the Turnstile click (R8)", () => {
  // As on the Cloudflare sign-up page: an empty shadow host 6 px taller than the frame, and the renamed field.
  const HOST = `<div><div data-box="16,296,300,71"></div><input type="hidden" name="cf_challenge_response" id="cf-chl-widget-ab12_response" value=""></div>`;
  const inWidget = (point: Point) => point.x < TURNSTILE_BOX.x + TURNSTILE_BOX.width && point.y > TURNSTILE_BOX.y;

  function coveredTab(layer: string): ScriptedTab {
    const tab = new ScriptedTab(`${HOST}${layer}`, PAGE);
    tab.addFrame({ frameId: "f2", url: TURNSTILE_FRAME, visible: true, box: TURNSTILE_BOX });
    tab.onClick = (point) => {
      if (inWidget(point)) tab.read(`document.getElementById("cf-chl-widget-ab12_response").value = "passed"`);
    };
    return tab;
  }

  it("passes on a renamed response field that keeps the cf-chl-widget id", async () => {
    const tab = coveredTab("");
    const attempt = await solver.attempt(challengeOf("turnstile", PAGE, { frameId: "f2" }), solverContext(tab));
    expect(attempt).toEqual({ outcome: "solved", solverId: "builtin", costCents: 0 });
    expect(tab.clicks()).toHaveLength(1);
  });

  it("turns the wheel once to bring a widget below the fold to the middle of the viewport, then clicks", async () => {
    const tab = turnstileTab();
    tab.childFrames[0]!.box = { ...TURNSTILE_BOX, y: 900 };
    tab.onScroll = (deltaY) => {
      tab.childFrames[0]!.box = { ...TURNSTILE_BOX, y: 900 - deltaY };
    };
    tab.onClick = fillTurnstile(tab);
    const attempt = await solver.attempt(challengeOf("turnstile", PAGE, { frameId: "f2" }), solverContext(tab));
    expect(attempt.outcome).toBe("solved");
    const scrolls = tab.calls.filter((call) => call.method === "scroll");
    expect(scrolls).toEqual([{ method: "scroll", deltaY: Math.round(900 + TURNSTILE_BOX.height / 2 - 800 / 2) }]);
    expectInside(tab.clicks()[0], TURNSTILE_BOX.x + 28, 800 / 2, 5);
  });

  it("waits for the box to stop moving after the wheel turn, then clicks where it settled", async () => {
    const tab = turnstileTab();
    tab.childFrames[0]!.box = { ...TURNSTILE_BOX, y: 900 };
    let target = 900;
    tab.onScroll = (deltaY) => {
      target = 900 - deltaY;
    };
    tab.onRead = () => {
      const frame = tab.childFrames[0]!;
      frame.box = { ...frame.box!, y: Math.max(target, frame.box!.y - 200) };
    };
    tab.onClick = fillTurnstile(tab);
    expect((await solver.attempt(challengeOf("turnstile", PAGE, { frameId: "f2" }), solverContext(tab))).outcome).toBe("solved");
    expectInside(tab.clicks()[0], TURNSTILE_BOX.x + 28, target + TURNSTILE_BOX.height / 2, 4);
  });

  it("closes a OneTrust banner whose dark filter covers the checkbox, then clicks the checkbox", async () => {
    const tab = coveredTab(`<div id="onetrust-consent-sdk"><div class="onetrust-pc-dark-filter" data-box="0,0,1280,800"></div>
      <button id="onetrust-reject-all-handler" data-box="800,700,150,40" onclick="document.getElementById('onetrust-consent-sdk').remove()">Reject All</button></div>`);
    const ctx = solverContext(tab);
    const attempt = await solver.attempt(challengeOf("turnstile", PAGE, { frameId: "f2" }), ctx);
    expect(attempt).toEqual({ outcome: "solved", solverId: "builtin", costCents: 0 });
    const [reject, checkbox] = tab.clicks();
    expect(tab.clicks()).toHaveLength(2);
    expect(reject).toEqual({ x: 875, y: 720 });
    expectInside(checkbox, TURNSTILE_BOX.x + 28, TURNSTILE_BOX.y + TURNSTILE_BOX.height / 2, 4);
    expect(ctx.log.lines.join("\n")).toContain("onetrust-pc-dark-filter");
  });

  it("fails with widget_covered when the OneTrust banner stays after its button", async () => {
    const tab = coveredTab(`<div id="onetrust-consent-sdk"><div class="onetrust-pc-dark-filter" data-box="0,0,1280,800"></div>
      <button class="onetrust-close-btn-handler" data-box="960,700,40,40"></button></div>`);
    const attempt = await solver.attempt(challengeOf("turnstile", PAGE, { frameId: "f2" }), solverContext(tab));
    expect(attempt).toMatchObject({ outcome: "failed", errorCode: "widget_covered" });
    expect(tab.clicks()).toEqual([{ x: 980, y: 720 }]);
  });

  it("fails with widget_covered and no click under a layer of no known banner", async () => {
    const tab = coveredTab(`<div class="modal-backdrop" data-box="0,0,1280,800"></div>`);
    const ctx = solverContext(tab);
    const attempt = await solver.attempt(challengeOf("turnstile", PAGE, { frameId: "f2" }), ctx);
    expect(attempt).toEqual({ outcome: "failed", errorCode: "widget_covered", solverId: "builtin", costCents: 0 });
    expect(tab.clicks()).toEqual([]);
    expect(ctx.log.lines.join("\n")).toContain("div.modal-backdrop");
  });

  it("clicks in the page's CSS pixels when listFrames gives the box at another scale, as on a phone profile", async () => {
    // The page draws the widget at twice the listFrames box: CSS box (32, 592, 600, 130).
    const tab = new ScriptedTab(
      `<div><div data-box="32,592,600,142"></div><input type="hidden" id="cf-chl-widget-ab12_response" value=""></div>
      <div id="onetrust-consent-sdk"><div class="onetrust-pc-dark-filter" data-box="0,0,1024,768"></div>
      <button id="onetrust-reject-all-handler" data-box="700,800,200,60">Reject All</button>
      <button class="onetrust-close-btn-handler" data-box="980,20,30,30" onclick="document.getElementById('onetrust-consent-sdk').remove()"></button></div>`,
      PAGE,
    );
    tab.addFrame({ frameId: "f2", url: TURNSTILE_FRAME, visible: true, box: TURNSTILE_BOX });
    tab.onClick = (point) => {
      if (point.x < 632 && point.y > 592) tab.read(`document.getElementById("cf-chl-widget-ab12_response").value = "passed"`);
    };
    expect((await solver.attempt(challengeOf("turnstile", PAGE, { frameId: "f2" }), solverContext(tab))).outcome).toBe("solved");
    const [close, checkbox] = tab.clicks();
    expect(tab.clicks()).toHaveLength(2);
    expect(close).toEqual({ x: 995, y: 35 });
    expectInside(checkbox, 32 + 28, 592 + 65, 4);
  });
});

describe("built-in solver on the Cloudflare challenge page", () => {
  const CHALLENGE_PAGE = "https://www.shop.example/products";

  function challengeTab(): ScriptedTab {
    const tab = new ScriptedTab("<title>Just a moment...</title>", CHALLENGE_PAGE);
    tab.addFrame({ frameId: "f2", url: TURNSTILE_FRAME, visible: true, box: TURNSTILE_BOX });
    return tab;
  }

  it("clicks the page's Turnstile frame and passes on a new cf_clearance cookie", async () => {
    const tab = challengeTab();
    tab.cookies = [{ name: "cf_clearance", value: "old", domain: ".www.shop.example", path: "/", expires: -1, httpOnly: true, secure: true, sameSite: "None" }];
    tab.onClick = () => {
      tab.cookies = [{ ...tab.cookies[0]!, value: "new" }];
    };
    const attempt = await solver.attempt(challengeOf("cloudflare-challenge", CHALLENGE_PAGE), solverContext(tab));
    expect(attempt.outcome).toBe("solved");
    expect(tab.clicks()).toHaveLength(1);
    expectInside(tab.clicks()[0], TURNSTILE_BOX.x + 28, TURNSTILE_BOX.y + TURNSTILE_BOX.height / 2, 4);
  });

  it("passes when the page leaves the challenge title after the click", async () => {
    const tab = challengeTab();
    tab.onClick = () => tab.navigate(CHALLENGE_PAGE, "<title>Products</title>");
    expect((await solver.attempt(challengeOf("cloudflare-challenge", CHALLENGE_PAGE), solverContext(tab))).outcome).toBe("solved");
  });

  it("gives a challenge page with no widget the check time with no click", async () => {
    const tab = new ScriptedTab("<title>Just a moment...</title>", CHALLENGE_PAGE);
    const ctx = solverContext(tab);
    expect(await solver.attempt(challengeOf("cloudflare-challenge", CHALLENGE_PAGE), ctx)).toMatchObject({ outcome: "failed", errorCode: "widget_not_found" });
    expect(tab.clicks()).toEqual([]);
    expect(ctx.clock.elapsedMs()).toBe(BUILTIN_TIMING.turnstileSettleMs + BUILTIN_TIMING.turnstileCheckMs);
  });
});

describe("built-in solver on the reCAPTCHA checkbox", () => {
  function recaptchaTab(): ScriptedTab {
    const tab = new ScriptedTab("<form><div class='g-recaptcha'><textarea name='g-recaptcha-response'></textarea></div></form>", PAGE);
    tab.addFrame({ frameId: "f2", url: ANCHOR, visible: true, box: ANCHOR_BOX }, '<span id="recaptcha-anchor" aria-checked="false"></span>');
    tab.addFrame({ frameId: "f3", url: "https://www.google.com/recaptcha/api2/bframe?k=x", visible: false, box: { x: 0, y: 0, width: 400, height: 580 } });
    return tab;
  }

  it("clicks once 27 px from the anchor's left edge and passes on the checked state", async () => {
    const tab = recaptchaTab();
    tab.onClick = () => void tab.frameWindows.get("f2")?.eval('document.querySelector("#recaptcha-anchor").setAttribute("aria-checked", "true")');
    const attempt = await solver.attempt(challengeOf("recaptcha-v2", PAGE, { frameId: "f2" }), solverContext(tab));
    expect(attempt).toEqual({ outcome: "solved", solverId: "builtin", costCents: 0 });
    expect(tab.clicks()).toHaveLength(1);
    expectInside(tab.clicks()[0], ANCHOR_BOX.x + 27, ANCHOR_BOX.y + ANCHOR_BOX.height / 2, 4);
  });

  it("fails with image_grid when the bframe shows after the click", async () => {
    const tab = recaptchaTab();
    tab.onClick = () => {
      tab.childFrames[1]!.visible = true;
    };
    const ctx = solverContext(tab);
    const attempt = await solver.attempt(challengeOf("recaptcha-v2", PAGE, { frameId: "f2" }), ctx);
    expect(attempt).toEqual({ outcome: "failed", errorCode: "image_grid", solverId: "builtin", costCents: 0 });
    expect(tab.clicks()).toHaveLength(1);
    expect(ctx.clock.elapsedMs()).toBeLessThan(BUILTIN_TIMING.recaptchaCheckMs);
  });

  it("fails with check_failed after 10 s when nothing changes", async () => {
    const ctx = solverContext(recaptchaTab());
    expect(await solver.attempt(challengeOf("recaptcha-v2", PAGE, { frameId: "f2" }), ctx)).toMatchObject({ outcome: "failed", errorCode: "check_failed" });
    expect(ctx.clock.elapsedMs()).toBe(BUILTIN_TIMING.recaptchaCheckMs);
  });
});
