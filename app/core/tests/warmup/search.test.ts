// R4: a search types a list term into the search element of the engine page
// and clicks only a result whose host is a site of the plan lists.

import { describe, expect, it } from "vitest";
import { runBrowsingLoop, type RobotEvent } from "../../src/warmup/browsingLoop.ts";
import { clickPoint } from "../../src/warmup/linkRules.ts";
import { createRobotTools } from "../../src/warmup/robotTools.ts";
import { runSearch, searchField, type SearchSteps } from "../../src/warmup/search.ts";
import { createSeededRandom, warmupSeed } from "../../src/warmup/seededRandom.ts";
import { createAutoClock, createFakeWeb, fixtureList, loadPages, loopHarness, SEARCH_TERMS, siteList } from "./fakeRobotTools.ts";

const pages = loadPages("sites.json", "search.json");
const LIST_HOSTS = ["www.news.example", "www.shop.example"];
const ALLOWED_RESULTS = new Set(["https://www.news.example/politik/artikel-2", "https://www.shop.example/produkt/lampe"]);

function plainSteps(seed: string) {
  const clock = createAutoClock();
  const web = createFakeWeb(pages, clock);
  const tools = createRobotTools(web.run);
  const random = createSeededRandom(seed);
  const events: RobotEvent[] = [];
  const steps: SearchSteps = {
    tools,
    random,
    record: (event) => events.push(event),
    open: async (url) => (await tools.navigate(url)).url,
    async awaitNavigation(before) {
      return (await tools.waitForLoadState("domcontentloaded", before + 1, 1000)).url;
    },
    read: async () => undefined,
    async clickLink(link) {
      const before = (await tools.loadState()).navigationCount;
      const point = clickPoint(link.box, random);
      await tools.clickAt(point.x, point.y);
      return steps.awaitNavigation(before, link.href);
    },
  };
  return { steps, web, events };
}

describe("search (spec 2.6.1, R4)", () => {
  it("picks the editable search field nearest the top", () => {
    const engine = pages["https://www.search.example/"];
    const elements = (engine?.elements ?? []).map((element) => ({ focusable: true, editable: false, box: { x: 0, y: 0, width: 1, height: 1 }, ...element }));
    expect(searchField(elements)?.ref).toBe("q");
    expect(searchField(elements.filter((element) => element.ref !== "q"))?.ref).toBe("feedback");
    expect(searchField(elements.filter((element) => !element.editable))).toBeUndefined();
  });

  it.each(Array.from({ length: 8 }, (_, index) => `search-${index}`))("seed %s types the term into the field and clicks a list result", async (seed) => {
    const { steps, web, events } = plainSteps(seed);
    const outcome = await runSearch(steps, { searchEngine: "https://www.search.example/", term: "wetter morgen", listHosts: LIST_HOSTS, denyPhrases: ["kasse", "checkout"] });
    expect(web.named("type").map((call) => call.args)).toEqual([{ ref: "q", text: "wetter morgen" }]);
    expect(web.named("press_key").map((call) => call.args)).toEqual([{ ref: "q", key: "Enter" }]);
    expect(events).toEqual([{ kind: "search", url: "https://www.search.example/", detail: "wetter morgen" }]);
    const clicks = web.named("click_at");
    expect(clicks).toHaveLength(1);
    expect(clicks[0]?.url).toBe("https://www.search.example/search?q=term");
    expect(ALLOWED_RESULTS.has(clicks[0]?.hit?.label ?? "")).toBe(true);
    expect(outcome.kind).toBe("result");
  });

  it("ends the action when the engine page has no search field", async () => {
    const { steps, web } = plainSteps("no-field");
    const outcome = await runSearch(steps, { searchEngine: "https://www.news.example/politik/artikel-1", term: "x", listHosts: LIST_HOSTS, denyPhrases: [] });
    expect(outcome.kind).toBe("no_field");
    expect(web.named("type")).toHaveLength(0);
  });

  it("clicks nothing when no result is a list site", async () => {
    const { steps, web } = plainSteps("no-result");
    const outcome = await runSearch(steps, { searchEngine: "https://www.search.example/", term: "x", listHosts: ["www.elsewhere.example"], denyPhrases: [] });
    expect(outcome.kind).toBe("no_result");
    expect(web.named("click_at")).toHaveLength(0);
  });

  it("in the loop, every term comes from the list and every result click is a list site", async () => {
    const list = siteList("builtin:DE", fixtureList.sites.slice(0, 2), { searchEngine: "https://www.search.example/", searchTerms: SEARCH_TERMS });
    let searches = 0;
    for (let day = 1; day <= 6; day += 1) {
      const harness = loopHarness(pages, warmupSeed("plan-s", "profile-s", day), { lists: [list], globalList: null, options: { search: true, video: false, cookieBanners: "accept" } });
      await runBrowsingLoop(harness.input);
      for (const event of harness.events.filter((entry) => entry.kind === "search")) {
        searches += 1;
        expect(SEARCH_TERMS).toContain(event.detail);
      }
      for (const call of harness.web.calls.filter((entry) => entry.name === "click_at" && entry.url.startsWith("https://www.search.example/search"))) {
        expect(ALLOWED_RESULTS.has(call.hit?.label ?? "")).toBe(true);
      }
    }
    expect(searches).toBeGreaterThan(0);
  });
});
