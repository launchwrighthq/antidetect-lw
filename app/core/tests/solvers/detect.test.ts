// D7 and the detector check of spec 3.3: fixture pages give the kind, the site
// key and the options of 2.4, the unsupported kinds come out as kinds of their
// own, and the detector script runs only in the isolated world.

import { describe, expect, it } from "vitest";
import { SOLVABLE_KINDS } from "@antidetect/contracts";
import { detectChallenges, scanChallenges } from "../../src/solvers/detect/detector.ts";
import { findRecipeTargets } from "../../src/solvers/detect/recipeTargets.ts";
import { fakeTab, TAB } from "./detectFakeTab.ts";

const CF_TEST_KEY = "1x00000000000000000000AA";
const GOOGLE_TEST_KEY = "6LeIxAcTAAAAAJcZVRqyHh71UMIEGNQ_MXjiZKhI"; // public site key: gitleaks:allow
const HCAPTCHA_TEST_KEY = "10000000-ffff-ffff-ffff-000000000001";

async function detect(name: string) {
  const tab = fakeTab(name);
  const challenges = await detectChallenges(tab.ctx);
  return { challenges, tab };
}

describe("Turnstile widget", () => {
  it("reads data-sitekey, data-action and data-cdata of the .cf-turnstile owner", async () => {
    const { challenges } = await detect("turnstile");
    expect(challenges).toEqual([
      {
        kind: "turnstile",
        tabId: TAB,
        host: "shop.example",
        pageUrl: "https://shop.example/login",
        frameId: "ts",
        box: { x: 20, y: 300, width: 300, height: 65 },
        siteKey: CF_TEST_KEY,
        options: { action: "login", cdata: "session-42" },
      },
    ]);
  });

  it("falls back to the key in the frame URL when no .cf-turnstile element exists", async () => {
    const { challenges } = await detect("turnstile-explicit");
    expect(challenges).toHaveLength(1);
    expect(challenges[0]).toMatchObject({ kind: "turnstile", siteKey: CF_TEST_KEY, options: {} });
  });

  it("pairs two widgets with their frames by site key, not by order", async () => {
    const { challenges } = await detect("turnstile-two");
    expect(challenges.map((c) => [c.frameId, c.siteKey, c.options.action])).toEqual([
      ["ts-b", "2x00000000000000000000AB", "second"],
      ["ts-a", CF_TEST_KEY, "first"],
    ]);
  });

  it("reads the owner attributes in a child frame, and keeps the top page URL", async () => {
    const { challenges, tab } = await detect("turnstile-embed");
    expect(challenges).toHaveLength(1);
    expect(challenges[0]).toMatchObject({ kind: "turnstile", frameId: "ts", siteKey: CF_TEST_KEY, options: { action: "embed" } });
    expect(challenges[0]?.pageUrl).toBe("https://news.example/");
    expect(tab.evaluates.map((call) => call.frameId)).toEqual([undefined, "embed"]);
  });

  it("ignores a hidden Turnstile frame", async () => {
    const { challenges, tab } = await detect("turnstile-hidden");
    expect(challenges).toEqual([]);
    expect(tab.evaluates).toEqual([]);
  });

  it("finds a Turnstile frame the engine calls not visible when its box is on screen, as in a closed shadow root", async () => {
    const { challenges } = await detect("turnstile-shadow");
    expect(challenges).toHaveLength(1);
    expect(challenges[0]).toMatchObject({ kind: "turnstile", frameId: "ts" });
  });
});

describe("Cloudflare challenge page", () => {
  it("gives one cloudflare-challenge with the page widget as its frame, and no turnstile", async () => {
    const { challenges } = await detect("cf-challenge");
    expect(challenges).toEqual([
      {
        kind: "cloudflare-challenge",
        tabId: TAB,
        host: "shop.example",
        pageUrl: "https://shop.example/",
        frameId: "cf-widget",
        box: { x: 610, y: 260, width: 300, height: 65 },
        options: {},
      },
    ]);
  });

  it("finds the page by its title before the widget frame loads", async () => {
    const { challenges, tab } = await detect("cf-challenge-loading");
    expect(challenges).toEqual([{ kind: "cloudflare-challenge", tabId: TAB, host: "shop.example", pageUrl: "https://shop.example/", options: {} }]);
    expect(tab.listTabsCalls()).toBe(1);
  });

  it("needs the _cf_chl_opt script: the title alone is no challenge", async () => {
    const { challenges, tab } = await detect("just-a-moment-post");
    expect(challenges).toEqual([]);
    expect(tab.evaluates).toHaveLength(1);
  });
});

describe("reCAPTCHA v2", () => {
  it("reads k of the anchor and data-s of the widget, for Google's test key", async () => {
    const { challenges } = await detect("recaptcha");
    expect(challenges).toEqual([
      {
        kind: "recaptcha-v2",
        tabId: TAB,
        host: "demo.example",
        pageUrl: "https://demo.example/recaptcha",
        frameId: "anchor",
        box: { x: 40, y: 180, width: 304, height: 78 },
        siteKey: GOOGLE_TEST_KEY,
        options: { invisible: false, enterprise: false, dataS: "fixture-s-token" },
      },
    ]);
  });

  it("marks size=invisible, and counts it only while the image grid shows", async () => {
    expect((await detect("recaptcha-invisible-idle")).challenges).toEqual([]);
    const { challenges } = await detect("recaptcha-invisible-grid");
    expect(challenges).toHaveLength(1);
    expect(challenges[0]).toMatchObject({ kind: "recaptcha-v2", frameId: "anchor", siteKey: GOOGLE_TEST_KEY, options: { invisible: true, enterprise: false } });
  });

  it("marks the enterprise anchor on www.recaptcha.net", async () => {
    const { challenges } = await detect("recaptcha-enterprise");
    expect(challenges).toHaveLength(1);
    expect(challenges[0]).toMatchObject({ kind: "recaptcha-v2", siteKey: GOOGLE_TEST_KEY, options: { invisible: false, enterprise: true } });
  });
});

describe("hCaptcha", () => {
  it("reads sitekey from the checkbox frame fragment and skips the challenge frame", async () => {
    const { challenges } = await detect("hcaptcha");
    expect(challenges).toEqual([
      {
        kind: "hcaptcha",
        tabId: TAB,
        host: "forum.example",
        pageUrl: "https://forum.example/signup",
        frameId: "hc-box",
        box: { x: 40, y: 300, width: 303, height: 78 },
        siteKey: HCAPTCHA_TEST_KEY,
        options: {},
      },
    ]);
  });

  it("marks frame=checkbox-invisible, and counts it only while the challenge frame shows", async () => {
    expect((await detect("hcaptcha-invisible-idle")).challenges).toEqual([]);
    const { challenges } = await detect("hcaptcha-invisible-grid");
    expect(challenges).toHaveLength(1);
    expect(challenges[0]).toMatchObject({ kind: "hcaptcha", frameId: "hc-invisible", siteKey: HCAPTCHA_TEST_KEY, options: { invisible: true } });
  });
});

describe("Arkose", () => {
  it("reads the /v2/<key>/ path, the API subdomain and data[blob], and skips the nested game frame", async () => {
    const { challenges } = await detect("arkose");
    expect(challenges).toEqual([
      {
        kind: "arkose",
        tabId: TAB,
        host: "social.example",
        pageUrl: "https://social.example/account/access",
        frameId: "ark",
        box: { x: 300, y: 120, width: 400, height: 450 },
        siteKey: "476068BF-9607-4799-B53D-966BE98E2B81", // public site key: gitleaks:allow
        options: { arkoseSubdomain: "client-api.arkoselabs.com", arkoseBlob: "fixture-blob-1" },
      },
    ]);
  });

  it.each([
    ["arkose-pk", "747B83EC-2CA3-43AD-A7DF-701F286FBABA", "github-api.arkoselabs.com"],
    ["arkose-path", "B7D8911C-5CC8-A9A3-35B0-554ACEE604DA", "iframe.arkoselabs.com"],
  ])("reads the key of %s from pk= or the path, on any arkoselabs.com subdomain", async (name, key, subdomain) => {
    const { challenges } = await detect(name);
    expect(challenges).toHaveLength(1);
    expect(challenges[0]).toMatchObject({ kind: "arkose", siteKey: key, options: { arkoseSubdomain: subdomain } });
  });
});

describe("Facebook text captcha recipe", () => {
  it("finds the tfbimage image on an Instagram challenge page", async () => {
    const { challenges } = await detect("instagram-image");
    expect(challenges).toEqual([
      {
        kind: "image-text",
        tabId: TAB,
        host: "www.instagram.com",
        pageUrl: "https://www.instagram.com/challenge/?next=%2F",
        recipe: "facebook-text",
        box: { x: 440, y: 220, width: 280, height: 70 },
        options: {},
      },
    ]);
  });

  it("gives the delivery code the field below the image and the Next button", async () => {
    const tab = fakeTab("instagram-image");
    const [challenge] = await detectChallenges(tab.ctx);
    expect(await findRecipeTargets(tab.ctx, challenge!)).toEqual({
      image: { x: 440, y: 220, width: 280, height: 70 },
      field: { x: 440, y: 310, width: 280, height: 36 },
      submit: { x: 440, y: 370, width: 280, height: 40 },
    });
  });

  it("takes the submit button of a localized form and skips a text field above the image", async () => {
    const tab = fakeTab("facebook-image-localized");
    const [challenge] = await detectChallenges(tab.ctx);
    expect(challenge).toMatchObject({ kind: "image-text", recipe: "facebook-text", host: "www.facebook.com" });
    const targets = await findRecipeTargets(tab.ctx, challenge!);
    expect(targets?.field).toEqual({ x: 300, y: 300, width: 280, height: 36 });
    expect(targets?.submit).toEqual({ x: 440, y: 360, width: 120, height: 40 });
  });

  it("shifts the boxes of a recipe in a child frame into the top viewport", async () => {
    const tab = fakeTab("image-in-frame");
    const [challenge] = await detectChallenges(tab.ctx);
    expect(challenge).toMatchObject({ kind: "image-text", frameId: "fb", box: { x: 350, y: 260, width: 280, height: 70 } });
    expect((await findRecipeTargets(tab.ctx, challenge!))?.submit).toEqual({ x: 490, y: 420, width: 120, height: 40 });
  });

  it("refuses the same shape when the image is not on facebook.com or instagram.com", async () => {
    expect(await scanChallenges(fakeTab("image-lookalike").ctx)).toEqual([]);
  });
});

describe("kinds with no solver (D7)", () => {
  it("names DataDome from its frame, and AWS WAF, GeeTest and reCAPTCHA v3 from the page", async () => {
    const { challenges } = await detect("unsupported");
    expect(challenges.map((c) => [c.kind, c.siteKey])).toEqual([
      ["datadome", undefined],
      ["aws-waf", undefined],
      ["geetest", undefined],
      ["recaptcha-v3", "6LcV3fixtureKeyAAAAAAAAAAAAAAAAAAAAAAAAA"],
    ]);
    expect(challenges.some((c) => SOLVABLE_KINDS.includes(c.kind))).toBe(false);
  });

  it("finds the page-only kinds on a full scan, and the watcher scan skips the page", async () => {
    const watch = await detect("unsupported-dom");
    expect(watch.challenges).toEqual([]);
    expect(watch.tab.evaluates).toEqual([]);
    const kinds = (await scanChallenges(fakeTab("unsupported-dom").ctx)).map((c) => c.kind);
    expect(kinds).toEqual(["aws-waf", "geetest", "recaptcha-v3"]);
  });
});

describe("detector runs", () => {
  it("reads only listFrames and the tab title on a page with no candidate", async () => {
    const { challenges, tab } = await detect("plain");
    expect(challenges).toEqual([]);
    expect(tab.evaluates).toEqual([]);
    expect(tab.listTabsCalls()).toBe(1);
  });

  it("runs every script in the isolated world, never in a captcha frame", async () => {
    for (const name of ["turnstile", "cf-challenge", "recaptcha", "hcaptcha", "arkose", "instagram-image", "turnstile-embed"]) {
      const { tab } = await detect(name);
      expect(tab.evaluates.every((call) => call.world === "isolated")).toBe(true);
      expect(tab.evaluates.map((call) => call.frameId)).not.toContain("ts");
    }
  });

  it("uses the frame URL when the owner frame detached after listFrames", async () => {
    const tab = fakeTab("turnstile-embed", { detached: ["embed"] });
    const challenges = await detectChallenges(tab.ctx);
    expect(challenges).toHaveLength(1);
    expect(challenges[0]).toMatchObject({ kind: "turnstile", siteKey: CF_TEST_KEY, options: {} });
  });

  it("throws with the frame named when the detector script fails", async () => {
    await expect(detectChallenges(fakeTab("turnstile", { failing: ["main"] }).ctx)).rejects.toThrow(
      "the captcha detector failed in the main frame of tab tab-1: fixture script failure",
    );
  });

  it("stops when the signal aborts", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(detectChallenges(fakeTab("turnstile", { signal: controller.signal }).ctx)).rejects.toThrow();
  });
});
