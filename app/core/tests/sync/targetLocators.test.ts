// Locator candidates and the follower match (window-synchronizer spec 2.4, D3).

import { describe, expect, it } from "vitest";
import { isChallengeUrl } from "../../src/sync/challengeOrigins.ts";
import { findTarget, locatorCandidates } from "../../src/sync/targetLocators.ts";
import { descriptor, SUBMIT, startFakeProfile } from "./syncHarness.ts";

describe("locatorCandidates", () => {
  it("lists role and name with nth, id, test id, text with tag and the CSS path in that order", () => {
    const d = descriptor({ role: "button", name: "Save \"draft\"", nth: 2, id: "save", testId: "save-btn", tag: "button", text: "Save", cssPath: "#form > button" });
    expect(locatorCandidates(d)).toEqual([
      { selector: "role=button[name=\"Save \\\"draft\\\"\" s]", nth: 2 },
      { selector: "css=#save", nth: 0 },
      { selector: "css=[data-testid=\"save-btn\"]", nth: 0 },
      { selector: "css=button", hasText: "Save", nth: 0 },
      { selector: "css=#form > button", nth: 0 },
    ]);
  });

  it("skips an id with a run of 6 or more digits", () => {
    const candidates = locatorCandidates(descriptor({ id: "input-1700000123" }));
    expect(candidates.map((c) => c.selector)).not.toContain("css=#input-1700000123");
    expect(locatorCandidates(descriptor({ id: "row-12345" })).map((c) => c.selector)).toContain("css=#row-12345");
  });

  it("escapes an id that starts with a digit", () => {
    expect(locatorCandidates(descriptor({ id: "1st" }))[1]).toEqual({ selector: "css=#\\31 st", nth: 0 });
  });

  it("gives only the CSS path when the probe found no role, name, id or text", () => {
    expect(locatorCandidates(descriptor({ role: null, name: null }))).toEqual([{ selector: "css=body > input:nth-of-type(1)", nth: 0 }]);
  });
});

describe("findTarget on a fake follower", () => {
  it("resolves the leader's Submit button to a visible box", async () => {
    const follower = await startFakeProfile(3);
    const match = await findTarget(follower.controller, follower.firstTab, SUBMIT, 1000);
    expect(match.found).toBe(true);
    if (match.found) {
      expect(match.target.selector).toBe("role=button[name=\"Submit\" s]");
      expect(match.box).toMatchObject({ x: 16, y: 120, width: 120, height: 40 });
    }
  });

  it("falls back to a later candidate when the role and name do not match", async () => {
    const follower = await startFakeProfile(4);
    const d = descriptor({ role: "button", name: "Absent", tag: "button", text: "Submit", cssPath: "body > nav" });
    const match = await findTarget(follower.controller, follower.firstTab, d, 1000);
    expect(match.found && match.target).toMatchObject({ selector: "css=button", hasText: "Submit" });
  });

  it("names the first candidate when nothing matches", async () => {
    const follower = await startFakeProfile(5);
    const d = descriptor({ role: "button", name: "Absent", tag: "button", text: null, cssPath: "body > nav" });
    const match = await findTarget(follower.controller, follower.firstTab, d, 300);
    expect(match).toEqual({ found: false, reason: "no visible match for role=button[name=\"Absent\" s] (match 0)" });
  });
});

describe("isChallengeUrl", () => {
  it("matches the six origins of 2.8 and their wildcards", () => {
    expect(isChallengeUrl("https://challenges.cloudflare.com/cdn-cgi/x")).toBe(true);
    expect(isChallengeUrl("https://newassets.hcaptcha.com/captcha/v1")).toBe(true);
    expect(isChallengeUrl("https://www.google.com/recaptcha/api2/anchor")).toBe(true);
    expect(isChallengeUrl("https://www.recaptcha.net/recaptcha/api2")).toBe(true);
    expect(isChallengeUrl("https://client-api.arkoselabs.com/fc")).toBe(true);
    expect(isChallengeUrl("https://geo.captcha-delivery.com/captcha")).toBe(true);
  });

  it("rejects other pages and URLs it cannot parse", () => {
    expect(isChallengeUrl("https://www.google.com/search")).toBe(false);
    expect(isChallengeUrl("https://hcaptcha.com.evil.test/")).toBe(false);
    expect(isChallengeUrl("http://challenges.cloudflare.com/")).toBe(false);
    expect(isChallengeUrl("about:blank")).toBe(false);
  });
});
