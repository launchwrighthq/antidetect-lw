// D6: one seed over the same fixture pages gives the same tool calls, and
// another day of the same plan and profile gives other calls.

import { describe, expect, it } from "vitest";
import { runBrowsingLoop } from "../../src/warmup/browsingLoop.ts";
import { warmupSeed } from "../../src/warmup/seededRandom.ts";
import { loadPages, loopHarness } from "./fakeRobotTools.ts";

const pages = loadPages("sites.json", "search.json");

async function replay(seed: string) {
  const harness = loopHarness(pages, seed, { returnUrls: ["https://www.news.example/"] });
  const outcome = await runBrowsingLoop(harness.input);
  return { outcome, calls: harness.web.calls.map(({ name, args }) => ({ name, args })), events: harness.events, elapsedMs: harness.clock.elapsedMs() };
}

describe("browsing replay (spec 2.6, D6)", () => {
  it("gives the same calls, events and outcome for one seed", async () => {
    const seed = warmupSeed("plan-1", "profile-1", 1);
    const first = await replay(seed);
    const second = await replay(seed);
    expect(first.calls.length).toBeGreaterThan(50);
    expect(second.calls).toEqual(first.calls);
    expect(second.events).toEqual(first.events);
    expect(second.outcome).toEqual(first.outcome);
  });

  it("gives other calls on another day", async () => {
    const dayOne = await replay(warmupSeed("plan-1", "profile-1", 1));
    const dayTwo = await replay(warmupSeed("plan-1", "profile-1", 2));
    expect(dayTwo.calls).not.toEqual(dayOne.calls);
  });

  it("gives other calls for another profile on the same day", async () => {
    const one = await replay(warmupSeed("plan-1", "profile-1", 1));
    const two = await replay(warmupSeed("plan-1", "profile-2", 1));
    expect(two.calls).not.toEqual(one.calls);
  });

  it("spends the budget and ends after the page in progress", async () => {
    const run = await replay(warmupSeed("plan-1", "profile-1", 3));
    expect(run.outcome.end).toBe("done");
    expect(run.outcome.reason).toBeNull();
    expect(run.outcome.spentMs).toBeGreaterThanOrEqual(1_200_000);
    // One page past the budget at most: the longest dwell plus one pause.
    expect(run.outcome.spentMs).toBeLessThan(1_200_000 + 400_000);
    expect(run.outcome.pages).toBeGreaterThan(5);
    expect(run.outcome.hosts.length).toBeGreaterThan(1);
  });
});
