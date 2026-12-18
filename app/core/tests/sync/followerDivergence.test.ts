// Divergence, Resync and Resume (window-synchronizer spec 2.8, D7, D8, D9).

import { describe, expect, it } from "vitest";
import { createFollowerRunner, type FollowerRunner } from "../../src/sync/followerRunner.ts";
import type { SyncAction } from "../../src/sync/syncTypes.ts";
import { descriptor, mulberry32, PAGE_URL, startFakeProfile, until, type FakeProfile } from "./syncHarness.ts";

interface Follower {
  profile: FakeProfile;
  runner: FollowerRunner;
  started: SyncAction[];
}

let leaderUrl = PAGE_URL;

async function follower(seed: number, url: string): Promise<Follower> {
  const profile = await startFakeProfile(seed, url);
  const started: SyncAction[] = [];
  const runner = createFollowerRunner({
    profileId: `p${seed}`,
    name: `Profile ${seed}`,
    controller: profile.controller,
    random: mulberry32(seed + 70),
    jitter: () => ({ minMs: 0, maxMs: 20 }),
    leaderUrl: () => leaderUrl,
    leaderTab: () => "L1",
    onChange: () => {},
    onActionStart: (action) => started.push(action),
    targetTimeoutMs: 300,
    pageTimeoutMs: 400,
  });
  runner.mapTab("L1", profile.firstTab);
  return { profile, runner, started };
}

const settled = (f: Follower, count: number) => f.started.length >= count && f.runner.snapshot().queued === 0;

function click(target = descriptor()): SyncAction {
  return { kind: "click", at: Date.now(), leaderTab: "L1", button: "left", modifiers: [], target };
}

describe("follower divergence", () => {
  it("diverges with target_not_found when no candidate matches, while the other follower keeps in_sync", async () => {
    const upload = `${PAGE_URL}upload`;
    const target = descriptor({ role: "button", name: "Add photos", tag: "button", text: "Add photos", cssPath: "body > aside", frameUrl: upload, editable: false });
    const matching = await follower(1, upload);
    const missing = await follower(2, PAGE_URL);
    for (const f of [matching, missing]) f.runner.enqueue(click(target));
    await until(() => missing.runner.snapshot().status === "diverged", "the divergence");
    await until(() => settled(matching, 1), "the matching click");
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(missing.runner.snapshot()).toMatchObject({ status: "diverged", reason: "target_not_found" });
    expect(missing.runner.snapshot().detail).toContain("role=button[name=\"Add photos\" s]");
    expect(matching.runner.snapshot()).toMatchObject({ status: "in_sync", reason: null });
  });

  it("diverges with challenge after an action on the /challenge page", async () => {
    const challenged = await follower(3, `${PAGE_URL}challenge`);
    const calm = await follower(4, PAGE_URL);
    for (const f of [challenged, calm]) f.runner.enqueue({ kind: "key", at: Date.now(), leaderTab: "L1", key: "Escape", modifiers: [] });
    await until(() => challenged.runner.snapshot().status === "diverged", "the challenge");
    await until(() => settled(calm, 1), "the calm key");
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(challenged.runner.snapshot()).toMatchObject({ reason: "challenge" });
    expect(challenged.runner.snapshot().detail).toContain("https://challenges.cloudflare.com");
    expect(calm.runner.snapshot().status).toBe("in_sync");
  });

  it("diverges with page_mismatch when the follower stays on another path after a leader navigation", async () => {
    const f = await follower(5, PAGE_URL);
    f.runner.enqueue({ kind: "pageNavigation", at: Date.now(), leaderTab: "L1", url: `${PAGE_URL}form?token=abc` });
    await until(() => f.runner.snapshot().status === "diverged", "the page check");
    expect(f.runner.snapshot()).toMatchObject({ reason: "page_mismatch" });
    expect(f.runner.snapshot().detail).toBe("the follower is on https://site.test/, the leader on https://site.test/form");
  });

  it("passes the page check when only the query differs", async () => {
    const f = await follower(6, `${PAGE_URL}form?session=one`);
    f.runner.enqueue({ kind: "pageNavigation", at: Date.now(), leaderTab: "L1", url: `${PAGE_URL}form?session=two#top` });
    await until(() => settled(f, 1), "the page check");
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(f.runner.snapshot().status).toBe("in_sync");
  });

  it("drops new actions while diverged, and Resync returns it to in_sync on the leader page", async () => {
    const f = await follower(7, PAGE_URL);
    f.runner.diverge("page_mismatch", "test");
    f.runner.enqueue(click());
    expect(f.runner.snapshot()).toMatchObject({ status: "diverged", queued: 0 });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(f.started).toHaveLength(0);
    expect(f.profile.engine.inputEvents).toHaveLength(0);

    leaderUrl = `${PAGE_URL}form`;
    await f.runner.resync();
    expect(f.runner.snapshot()).toMatchObject({ status: "in_sync", reason: null, detail: null });
    expect(f.profile.engine.listTabs().tabs[0]!.url).toBe(`${PAGE_URL}form`);
    leaderUrl = PAGE_URL;
  });

  it("keeps a challenge on Resume until the person fixes the follower, then returns to in_sync", async () => {
    const f = await follower(8, `${PAGE_URL}challenge`);
    leaderUrl = `${PAGE_URL}challenge`;
    f.runner.enqueue({ kind: "key", at: Date.now(), leaderTab: "L1", key: "Escape", modifiers: [] });
    await until(() => f.runner.snapshot().status === "diverged", "the challenge");
    await f.runner.resume();
    expect(f.runner.snapshot()).toMatchObject({ status: "diverged", reason: "challenge" });

    leaderUrl = PAGE_URL;
    await f.profile.controller.call("navigate", { url: PAGE_URL, tab: f.profile.firstTab });
    await f.runner.resume();
    expect(f.runner.snapshot()).toMatchObject({ status: "in_sync", reason: null });
    f.runner.enqueue(click());
    await until(() => settled(f, 2), "an action after resume");
  });
});
