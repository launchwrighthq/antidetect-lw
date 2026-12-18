// Answer delivery (spec 2.8, D6) and the "Token delivery", "Arkose delivery",
// "Cloudflare challenge at a provider" and "Image recipe" checks of 3.3.

import { describe, expect, it } from "vitest";
import { deliverToken } from "../../src/solvers/solve/delivery.ts";
import { SolveStepError } from "../../src/solvers/solve/errors.ts";
import { checkSuccess } from "../../src/solvers/solve/success.ts";
import { challengeOf, ScriptedTab, solverContext } from "./support/solvePage.ts";

const TURNSTILE_KEY = "1x00000000000000000000AA";
const RECAPTCHA_KEY = "6LeIxAcTAAAAAJcZVRqyHh71UMIEGNQ_MXjiZKhI"; // public site key: gitleaks:allow
const TOKEN = "0.fake-provider-token";
const PAGE = "https://shop.example/login";
const TURNSTILE_FRAME = "https://challenges.cloudflare.com/cdn-cgi/challenge-platform/turnstile/if/ov2/av0/normal";

const CALLBACK_SCRIPT = "<script>window.calls = []; window.record = (token) => window.calls.push(token);</script>";

function turnstilePage(callback = 'data-callback="record"'): ScriptedTab {
  const tab = new ScriptedTab(
    `${CALLBACK_SCRIPT}<form id="login">
      <div class="cf-turnstile" data-sitekey="${TURNSTILE_KEY}" ${callback}><input type="hidden" name="cf-turnstile-response" value=""></div>
    </form>
    <form id="other"><input type="hidden" name="cf-turnstile-response" value=""></form>`,
    PAGE,
  );
  tab.addFrame({ frameId: "f2", url: TURNSTILE_FRAME, visible: true, box: { x: 16, y: 296, width: 300, height: 65 } });
  return tab;
}

describe("Turnstile token delivery", () => {
  it("fills the fields of the widget's form in the main world and calls data-callback once with the token", async () => {
    const tab = turnstilePage();
    const ctx = solverContext(tab);
    const challenge = challengeOf("turnstile", PAGE, { frameId: "f2", siteKey: TURNSTILE_KEY });
    await deliverToken(challenge, { token: TOKEN }, ctx);
    expect(tab.read(`document.querySelector('#login [name="cf-turnstile-response"]').value`)).toBe(TOKEN);
    expect(tab.read(`document.querySelector('#other [name="cf-turnstile-response"]').value`)).toBe("");
    expect(tab.read("window.calls")).toEqual([TOKEN]);
    const delivery = tab.evaluations().find((call) => call.script.includes(TOKEN));
    expect(delivery?.world).toBe("main");
    expect(tab.evaluations().filter((call) => call.world === "main")).toHaveLength(1);
    expect(ctx.log.lines.join("\n")).not.toContain(TOKEN);
    expect(await checkSuccess(challenge, ctx)).toBe(true);
  });

  it("resolves a dotted callback name on window", async () => {
    const tab = turnstilePage('data-callback="app.handlers.done"');
    tab.read("window.app = { handlers: { done: (token) => window.calls.push('dotted:' + token) } }");
    await deliverToken(challengeOf("turnstile", PAGE, { frameId: "f2", siteKey: TURNSTILE_KEY }), { token: TOKEN }, solverContext(tab));
    expect(tab.read("window.calls")).toEqual([`dotted:${TOKEN}`]);
  });

  it("fails the success check when the widget frame shows its error state", async () => {
    const tab = turnstilePage();
    tab.frameWindows.get("f2")?.eval('document.body.innerHTML = \'<div id="fail">Error</div>\'');
    const ctx = solverContext(tab);
    const challenge = challengeOf("turnstile", PAGE, { frameId: "f2", siteKey: TURNSTILE_KEY });
    await deliverToken(challenge, { token: TOKEN }, ctx);
    expect(await checkSuccess(challenge, ctx)).toBe(false);
  });

  it("fills a field renamed with response-field-name by its cf-chl-widget id, as on the Cloudflare sign-up page", async () => {
    const tab = new ScriptedTab(`<form><div><div></div><input type="hidden" name="cf_challenge_response" id="cf-chl-widget-ab12_response" value=""></div></form>`, PAGE);
    tab.addFrame({ frameId: "f2", url: TURNSTILE_FRAME, visible: true, box: { x: 16, y: 296, width: 300, height: 65 } });
    const ctx = solverContext(tab);
    const challenge = challengeOf("turnstile", PAGE, { frameId: "f2", siteKey: TURNSTILE_KEY });
    await deliverToken(challenge, { token: TOKEN }, ctx);
    expect(tab.read(`document.querySelector('[name="cf_challenge_response"]').value`)).toBe(TOKEN);
    expect(await checkSuccess(challenge, ctx)).toBe(true);
  });

  it("refuses a page with no response field and no callback", async () => {
    const tab = new ScriptedTab(`<div class="cf-turnstile" data-sitekey="${TURNSTILE_KEY}"></div>`, PAGE);
    const delivery = deliverToken(challengeOf("turnstile", PAGE, { siteKey: TURNSTILE_KEY }), { token: TOKEN }, solverContext(tab));
    await expect(delivery).rejects.toBeInstanceOf(SolveStepError);
    await expect(delivery).rejects.toMatchObject({ code: "no_answer_field" });
  });

  it("refuses an answer with no token", async () => {
    const delivery = deliverToken(challengeOf("turnstile", PAGE), {}, solverContext(turnstilePage()));
    await expect(delivery).rejects.toMatchObject({ code: "answer_missing" });
  });
});

describe("reCAPTCHA token delivery", () => {
  const anchor = `https://www.google.com/recaptcha/api2/anchor?k=${RECAPTCHA_KEY}&size=normal`;

  function recaptchaPage(widgetAttributes: string): ScriptedTab {
    const tab = new ScriptedTab(
      `${CALLBACK_SCRIPT}<form><div class="g-recaptcha" data-sitekey="${RECAPTCHA_KEY}" ${widgetAttributes}>
        <textarea id="g-recaptcha-response" name="g-recaptcha-response"></textarea></div></form>`,
      PAGE,
    );
    tab.addFrame({ frameId: "f2", url: anchor, visible: true, box: { x: 10, y: 50, width: 304, height: 78 } }, '<span id="recaptcha-anchor" aria-checked="false"></span>');
    return tab;
  }

  it("fills g-recaptcha-response and calls data-callback once", async () => {
    const tab = recaptchaPage('data-callback="record"');
    await deliverToken(challengeOf("recaptcha-v2", PAGE, { frameId: "f2", siteKey: RECAPTCHA_KEY }), { gRecaptchaResponse: TOKEN }, solverContext(tab));
    expect(tab.read("document.querySelector('#g-recaptcha-response').value")).toBe(TOKEN);
    expect(tab.read("window.calls")).toEqual([TOKEN]);
  });

  it("finds the callback in ___grecaptcha_cfg.clients for the site key when no data-callback is set", async () => {
    const tab = recaptchaPage("");
    tab.read(`window.___grecaptcha_cfg = { clients: { 0: { other: { sitekey: "another-key", callback: () => window.calls.push("wrong") } },
      1: { a: { b: { sitekey: "${RECAPTCHA_KEY}", callback: "record" } } } } }`);
    await deliverToken(challengeOf("recaptcha-v2", PAGE, { frameId: "f2", siteKey: RECAPTCHA_KEY }), { gRecaptchaResponse: TOKEN }, solverContext(tab));
    expect(tab.read("window.calls")).toEqual([TOKEN]);
  });

  it("passes the success check when the callback navigates the page", async () => {
    const tab = recaptchaPage('data-callback="record"');
    tab.onRead = () => {
      if ((tab.read("(window.calls || []).length") as number) > 0) tab.navigate("https://shop.example/account");
    };
    const ctx = solverContext(tab);
    const challenge = challengeOf("recaptcha-v2", PAGE, { frameId: "f2", siteKey: RECAPTCHA_KEY });
    await deliverToken(challenge, { gRecaptchaResponse: TOKEN }, ctx);
    expect(await checkSuccess(challenge, ctx)).toBe(true);
  });
});

describe("Arkose delivery", () => {
  const ARKOSE_KEY = "2CB16598-CB82-4CF7-B332-5990DB66F3AB"; // public site key: gitleaks:allow

  it("fills fc-token, #FunCaptcha-Token and #verification-token, and runs the callback once", async () => {
    const tab = new ScriptedTab(
      `${CALLBACK_SCRIPT}<div id="arkose" data-pkey="${ARKOSE_KEY}" data-callback="record"></div>
      <form><input type="hidden" name="fc-token"></form>
      <input type="hidden" id="FunCaptcha-Token"><input type="hidden" id="verification-token">`,
      PAGE,
    );
    tab.addFrame({ frameId: "f2", url: `https://client-api.arkoselabs.com/v2/${ARKOSE_KEY}/enforcement.html`, visible: true, box: { x: 0, y: 0, width: 400, height: 400 } });
    const ctx = solverContext(tab);
    const challenge = challengeOf("arkose", PAGE, { frameId: "f2", siteKey: ARKOSE_KEY });
    await deliverToken(challenge, { token: TOKEN }, ctx);
    expect(tab.read(`[...document.querySelectorAll('[name="fc-token"], #FunCaptcha-Token, #verification-token')].map((field) => field.value)`)).toEqual([TOKEN, TOKEN, TOKEN]);
    expect(tab.read("window.calls")).toEqual([TOKEN]);
    expect(tab.evaluations().find((call) => call.world === "main")?.frameId).toBeUndefined();

    expect(await checkSuccess(challenge, ctx)).toBe(false);
    expect(ctx.clock.elapsedMs()).toBeGreaterThanOrEqual(10_000);
    tab.childFrames[0]!.visible = false;
    expect(await checkSuccess(challenge, ctx)).toBe(true);
  });
});

describe("Cloudflare challenge page delivery", () => {
  const CHALLENGE_PAGE = "https://www.shop.example/products";

  it("sets cf_clearance on the host, reloads the tab, and passes when the page leaves the challenge", async () => {
    const tab = new ScriptedTab("<title>Just a moment...</title>", CHALLENGE_PAGE);
    const ctx = solverContext(tab);
    const challenge = challengeOf("cloudflare-challenge", CHALLENGE_PAGE);
    await deliverToken(challenge, { cookies: { cf_clearance: "clearance-value" }, userAgent: ctx.userAgent }, ctx);
    const setCookies = tab.calls.find((call) => call.method === "setCookies");
    expect(setCookies).toEqual({
      method: "setCookies",
      cookies: [{ name: "cf_clearance", value: "clearance-value", domain: ".www.shop.example", path: "/", secure: true, httpOnly: true, sameSite: "None" }],
    });
    expect(tab.calls.map((call) => call.method).filter((method) => method === "setCookies" || method === "goHistory")).toEqual(["setCookies", "goHistory"]);
    expect(tab.calls.find((call) => call.method === "goHistory")).toEqual({ method: "goHistory", action: "reload" });
    expect(ctx.log.lines).toEqual([]);

    expect(await checkSuccess(challenge, ctx)).toBe(false);
    tab.navigate(CHALLENGE_PAGE, "<title>Products</title>");
    expect(await checkSuccess(challenge, ctx)).toBe(true);
  });

  it("warns when the provider solved with another user agent, and refuses an answer with no cf_clearance", async () => {
    const tab = new ScriptedTab("<title>Just a moment...</title>", CHALLENGE_PAGE);
    const ctx = solverContext(tab);
    await deliverToken(challengeOf("cloudflare-challenge", CHALLENGE_PAGE), { cookies: { cf_clearance: "v" }, userAgent: "Other/1.0" }, ctx);
    expect(ctx.log.lines.join("\n")).toContain("another user agent");
    expect(ctx.log.lines.join("\n")).not.toContain("Other/1.0");
    await expect(deliverToken(challengeOf("cloudflare-challenge", CHALLENGE_PAGE), { cookies: {} }, ctx)).rejects.toMatchObject({ code: "answer_missing" });
  });
});

describe("Image text delivery", () => {
  const IMAGE_PAGE = "https://www.instagram.com/challenge/";
  const IMAGE_BOX = { x: 20, y: 100, width: 200, height: 70 };

  function imagePage(): ScriptedTab {
    return new ScriptedTab(
      `<form>
        <p>Confirm you're human</p>
        <img src="https://www.facebook.com/captcha/tfbimage/abc" data-box="20,100,200,70">
        <input type="text" name="captcha_response" value="old" data-box="20,180,200,30">
        <div role="button" data-box="20,220,80,30" onclick="window.submitted = (window.submitted || 0) + 1">Next</div>
      </form>`,
      IMAGE_PAGE,
    );
  }

  const imageChallenge = () => challengeOf("image-text", IMAGE_PAGE, { recipe: "facebook-text", box: IMAGE_BOX });

  it("clicks the field, selects its text, types the answer and clicks submit when the setting is on", async () => {
    const tab = imagePage();
    const ctx = solverContext(tab);
    await deliverToken(imageChallenge(), { text: "x7Kp2" }, ctx);
    expect(tab.read("document.querySelector('[name=captcha_response]').value")).toBe("x7Kp2");
    expect(tab.read("window.submitted")).toBe(1);
    const steps = tab.calls.filter((call) => call.method !== "evaluate").map((call) => call.method);
    expect(steps).toEqual(["mouseMove", "clickAt", "keyboardPress", "keyboardType", "mouseMove", "clickAt"]);
    expect(tab.calls.find((call) => call.method === "keyboardPress")).toEqual({ method: "keyboardPress", key: "a", modifiers: ["Control"] });
    const [fieldClick, submitClick] = tab.clicks();
    expect(fieldClick).toEqual({ x: 120, y: 195 });
    expect(submitClick).toEqual({ x: 60, y: 235 });
  });

  it("types the answer and leaves submit alone when the setting is off", async () => {
    const tab = imagePage();
    const ctx = solverContext(tab);
    ctx.settings.submitImageCaptchas = false;
    await deliverToken(imageChallenge(), { text: "x7Kp2" }, ctx);
    expect(tab.read("document.querySelector('[name=captcha_response]').value")).toBe("x7Kp2");
    expect(tab.read("window.submitted ?? null")).toBeNull();
    expect(tab.clicks()).toHaveLength(1);
  });

  it("selects with Meta on a macOS user agent", async () => {
    const tab = imagePage();
    const ctx = solverContext(tab, { userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/141.0.0.0 Safari/537.36" }); // publish-audit: allow version string
    await deliverToken(imageChallenge(), { text: "abc" }, ctx);
    expect(tab.calls.find((call) => call.method === "keyboardPress")).toMatchObject({ modifiers: ["Meta"] });
  });

  it("fails the success check when the submit brings a new image, and passes on a navigation", async () => {
    const wrong = imagePage();
    wrong.onClick = () => void wrong.read("document.querySelector('img').src = 'https://www.facebook.com/captcha/tfbimage/def'");
    const wrongCtx = solverContext(wrong);
    const wrongChallenge = imageChallenge();
    await deliverToken(wrongChallenge, { text: "x7Kp2" }, wrongCtx);
    expect(await checkSuccess(wrongChallenge, wrongCtx)).toBe(false);

    const right = imagePage();
    let clicks = 0;
    right.onClick = () => {
      clicks += 1;
      if (clicks === 2) right.navigate("https://www.instagram.com/");
    };
    const rightCtx = solverContext(right);
    const rightChallenge = imageChallenge();
    await deliverToken(rightChallenge, { text: "x7Kp2" }, rightCtx);
    expect(await checkSuccess(rightChallenge, rightCtx)).toBe(true);
  });

  it("refuses a page with no image at the box", async () => {
    const tab = new ScriptedTab("<form><input type='text'></form>", IMAGE_PAGE);
    await expect(deliverToken(imageChallenge(), { text: "abc" }, solverContext(tab))).rejects.toMatchObject({ code: "no_answer_field" });
  });
});

it("refuses a kind with no delivery path", async () => {
  await expect(deliverToken(challengeOf("hcaptcha", PAGE), { token: TOKEN }, solverContext(new ScriptedTab("", PAGE)))).rejects.toMatchObject({
    code: "kind_not_deliverable",
  });
});
