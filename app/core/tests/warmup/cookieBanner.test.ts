// R3: a cookie banner in the main frame and one in a child frame get the click
// of the plan choice; a page with no match gives no_banner after a 5 s look.

import { describe, expect, it } from "vitest";
import type { WarmupCookieBanners } from "@antidetect/contracts";
import { runBrowsingLoop } from "../../src/warmup/browsingLoop.ts";
import { answerBanner, BANNER_LOOK_MS, BANNER_SETTLE_MS, bannerChoice, type BannerAnswer } from "../../src/warmup/cookieBanner.ts";
import { createRobotTools } from "../../src/warmup/robotTools.ts";
import { createSeededRandom } from "../../src/warmup/seededRandom.ts";
import { createAutoClock, createFakeWeb, fakePhrases, loadPages, loopHarness, siteList } from "./fakeRobotTools.ts";

const pages = loadPages("banners.json");

async function answerOn(url: string, mode: WarmupCookieBanners, language = "de-DE", seed = "banner") {
  const clock = createAutoClock();
  const web = createFakeWeb(pages, clock);
  const tools = createRobotTools(web.run);
  await tools.navigate(url);
  const signal = new AbortController().signal;
  const answer = await answerBanner({ tools, random: createSeededRandom(seed), clock, signal, mode, language, phrases: fakePhrases });
  return { answer, web, elapsedMs: clock.elapsedMs() };
}

describe("cookie banner answer (spec 2.6.3, R3)", () => {
  it.each([
    ["accept", "Alle akzeptieren", "accepted"],
    ["reject", "Alle ablehnen", "rejected"],
  ] as const)("clicks the main-frame %s button by its snapshot ref", async (mode, label, expected) => {
    const { answer, web } = await answerOn("https://www.main-banner.example/", mode);
    expect(answer).toBe(expected);
    const clicks = web.named("click");
    expect(clicks).toHaveLength(1);
    expect(clicks[0]?.hit?.label).toBe(label);
    expect(web.named("locator_click")).toHaveLength(0);
  });

  it.each([
    ["accept", "Alle akzeptieren", "accepted"],
    ["reject", "Alle ablehnen", "rejected"],
  ] as const)("clicks the %s button of the visible consent frame by locator_click", async (mode, label, expected) => {
    const { answer, web } = await answerOn("https://www.frame-banner.example/", mode);
    expect(answer).toBe(expected);
    const hits = web.named("locator_click").filter((call) => call.hit !== undefined);
    expect(hits).toHaveLength(1);
    expect(hits[0]?.args.frameId).toBe("cmp");
    expect(hits[0]?.hit?.label).toBe(label);
    expect(String(hits[0]?.args.selector)).toMatch(/^role=button\[name=".+"\]$/);
    expect(web.named("locator_click").some((call) => call.args.frameId === "hidden-cmp")).toBe(false);
  });

  it.each(["https://www.main-banner.example/", "https://www.frame-banner.example/"])(
    "waits on %s until the click of a touch tap fires before it returns",
    async (url) => {
      const { answer, elapsedMs } = await answerOn(url, "accept");
      expect(answer).toBe("accepted");
      expect(elapsedMs).toBeGreaterThanOrEqual(BANNER_SETTLE_MS);
      expect(elapsedMs).toBeLessThan(BANNER_LOOK_MS);
    },
  );

  it("finds an English phrase as a link whose name starts with it", async () => {
    const { answer, web } = await answerOn("https://www.english-banner.example/", "accept");
    expect(answer).toBe("accepted");
    expect(web.named("click")[0]?.args.ref).toBe("en-accept");
  });

  it("logs no_banner after looking for 5 s and never clicks a settings button", async () => {
    const { answer, web, elapsedMs } = await answerOn("https://www.no-banner.example/", "accept");
    expect(answer).toBe("no_banner");
    expect(elapsedMs).toBeGreaterThanOrEqual(BANNER_LOOK_MS);
    expect(elapsedMs).toBeLessThan(BANNER_LOOK_MS + 2_000);
    expect(web.named("click")).toHaveLength(0);
  });

  it("accepts about 70% of the sites on mixed, by the seeded generator", () => {
    const random = createSeededRandom("mixed-share");
    const answers = Array.from({ length: 2000 }, () => bannerChoice("mixed", random));
    const share = answers.filter((choice) => choice === "accept").length / answers.length;
    expect(share).toBeGreaterThan(0.66);
    expect(share).toBeLessThan(0.74);
    const again = createSeededRandom("mixed-share");
    expect(Array.from({ length: 2000 }, () => bannerChoice("mixed", again))).toEqual(answers);
  });
});

describe("cookie banner in the browsing loop", () => {
  it("answers once per site per session and records the answer", async () => {
    const list = siteList("builtin:DE", [
      { url: "https://www.main-banner.example/", theme: "news" },
      { url: "https://www.frame-banner.example/", theme: "news" },
      { url: "https://www.no-banner.example/", theme: "news" },
    ]);
    const harness = loopHarness(pages, "banner-loop", { lists: [list], globalList: null, options: { search: false, video: false, cookieBanners: "reject" } });
    await runBrowsingLoop(harness.input);
    const banners = harness.events.filter((event) => event.kind === "cookie_banner");
    const byUrl = new Map<string, BannerAnswer>(banners.map((event) => [event.url as string, event.detail as BannerAnswer]));
    expect(banners).toHaveLength(3);
    expect(byUrl.get("https://www.main-banner.example/")).toBe("rejected");
    expect(byUrl.get("https://www.frame-banner.example/")).toBe("rejected");
    expect(byUrl.get("https://www.no-banner.example/")).toBe("no_banner");
    expect(harness.events.filter((event) => event.kind === "navigate").length).toBeGreaterThan(3);
  });
});
