// Spec 2.6.2: with video on, the robot takes its video sites from every list
// of the session. A US profile has no video site in its country list, so with
// global on the video action comes from the global list.

import { describe, expect, it } from "vitest";
import { WARMUP_PLAN_DEFAULTS, type WarmupSiteList } from "@antidetect/contracts";
import { runBrowsingLoop } from "../../src/warmup/browsingLoop.ts";
import { sessionLists } from "../../src/warmup/sessionRunner.ts";
import { warmupSeed } from "../../src/warmup/seededRandom.ts";
import { fixtureList, loadPages, loopHarness, siteList } from "./fakeRobotTools.ts";

const pages = loadPages("sites.json", "search.json");
const videoSite = fixtureList.sites.find((site) => site.video === true)!;
const usList = siteList("builtin:US", fixtureList.sites.filter((site) => site.video !== true), { country: "US", language: "en" });
const globalList = siteList("builtin:global", [{ url: "https://www.wiki.example/", theme: "reference" }, videoSite], { country: "global", language: "en" });
const lists = new Map<string, WarmupSiteList>([usList, globalList].map((list) => [list.id, list]));
const deps = { siteLists: { get: (id: string) => lists.get(id) ?? null, forCountry: (country: string) => [...lists.values()].filter((list) => list.country === country) } };

async function usSession(global: boolean) {
  const settings = { ...WARMUP_PLAN_DEFAULTS, video: true, global };
  const harness = loopHarness(pages, warmupSeed("plan-v", "profile-us", 1), {
    ...sessionLists(deps, settings, "US"),
    language: "en-US",
    options: { search: false, video: true, cookieBanners: "accept" },
  });
  await runBrowsingLoop(harness.input);
  return harness;
}

describe("video sites (spec 2.6.2)", () => {
  it("reaches the video action from the global list for a US profile with global on", async () => {
    const harness = await usSession(true);
    const video = harness.events.filter((event) => event.kind === "video");
    expect(video.length).toBeGreaterThan(0);
    expect(video.every((event) => new URL(event.url!).pathname.startsWith("/watch/"))).toBe(true);
    expect(harness.web.calls.filter((call) => call.hit?.forbidden === true)).toEqual([]);
  });

  it("keeps video off when no list of the session holds a video site", async () => {
    const harness = await usSession(false);
    expect(harness.events.some((event) => event.kind === "video")).toBe(false);
  });
});
