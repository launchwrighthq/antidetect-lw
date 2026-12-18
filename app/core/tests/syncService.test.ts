// The sync run through a core on the fake engine, driven by the test-only fakePersonInput
// (window-synchronizer spec 2.7 to 2.9). Rows: D11 core part, D16 core part, D18, D19, D20.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { EngineMethod, InputEvent } from "@antidetect/contracts";
import { fakePersonInput } from "@antidetect/fake-engine";
import { inspect, type EngineController } from "@antidetect/mcp";
import type { ProfileSummary, SyncState, TextPreviewDto, SendTextResultDto } from "../src/index.ts";
import { postJson, requestJson, startCoreHarness, type CoreHarness } from "./support/coreHarness.ts";
import { SUBMIT, ev } from "./sync/syncHarness.ts";

const PAGE = "https://site.test/";
const FAST = { minMs: 0, maxMs: 10 };
const SEARCH = { selector: 'role=textbox[name="Search"]', nth: 0 };

// Each case waits for real follower replays and page checks on a loaded machine.
describe("sync service", { timeout: 30000 }, () => {
  let dir: string;
  let harness: CoreHarness;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-sync-service-"));
    harness = await startCoreHarness(dir, undefined, {
      sync: { randomFor: () => () => 0, log: () => undefined, runnerTimeouts: { pageTimeoutMs: 1500 } },
    });
  });

  afterEach(async () => {
    await harness.service.stop();
    await rm(dir, { recursive: true, force: true });
  });

  async function launched(name: string, display: "visible" | "hidden" = "visible"): Promise<string> {
    const id = (await postJson<ProfileSummary>(harness.base, "/api/profiles", { name, deviceProfileId: "dev-desktop" })).id;
    await postJson(harness.base, `/api/profiles/${id}/launch`, { display });
    return id;
  }

  function controller(profileId: string): EngineController {
    return harness.sessions.get(profileId)!.controller;
  }

  async function startSync(followerIds: string[]): Promise<{ leader: string; tab: string }> {
    const leader = await launched("Leader");
    await controller(leader).call("navigate", { url: PAGE });
    const started = await requestJson<SyncState>(harness.base, "POST", "/api/sync", { leaderId: leader, followerIds, jitter: FAST });
    expect(started.status).toBe(200);
    const { tabs } = await controller(leader).call("listTabs", {});
    return { leader, tab: tabs.find((entry) => entry.default)!.id };
  }

  async function person(profileId: string, events: InputEvent[]): Promise<void> {
    await fakePersonInput(await harness.socketOf(profileId), events);
  }

  function clickSubmit(tab: string): InputEvent[] {
    const at = Date.now();
    return [ev.down(at, 70, 140, SUBMIT, tab), ev.up(at + 80, 70, 140, tab)];
  }

  async function follower(profileId: string) {
    return (await harness.sync.state()).followers.find((entry) => entry.profileId === profileId)!;
  }

  // Records each engine method a profile's controller is called with.
  function recordCalls(profileId: string): Array<{ method: EngineMethod; params: unknown }> {
    const calls: Array<{ method: EngineMethod; params: unknown }> = [];
    const target = controller(profileId);
    const call = target.call.bind(target);
    target.call = ((method: EngineMethod, params: never) => {
      calls.push({ method, params });
      return call(method, params);
    }) as EngineController["call"];
    return calls;
  }

  it("D19: a leader click reaches each follower, which stays in_sync", async () => {
    const [first, second] = [await launched("First", "hidden"), await launched("Second", "hidden")];
    const { leader, tab } = await startSync([first, second]);
    await person(leader, clickSubmit(tab));
    for (const id of [first, second]) {
      await waitFor(async () => (await follower(id)).lastAction?.kind === "click", `the click in ${id}`);
      expect((await follower(id)).status).toBe("in_sync");
    }
  });

  it("D18: pause drops leader actions, resume runs the page check first", async () => {
    const [kept, moved] = [await launched("Kept", "hidden"), await launched("Moved", "hidden")];
    const { leader, tab } = await startSync([kept, moved]);
    await postJson(harness.base, "/api/sync/pause");
    expect((await harness.sync.state()).state).toBe("paused");
    await person(leader, clickSubmit(tab));
    await new Promise((resolve) => setTimeout(resolve, 1200));
    for (const id of [kept, moved]) expect(await follower(id)).toMatchObject({ lastAction: null, queued: 0 });

    await controller(moved).call("navigate", { url: "https://site.test/elsewhere" });
    const resumed = await postJson<SyncState>(harness.base, "/api/sync/resume");
    expect(resumed.state).toBe("running");
    expect(resumed.followers.find((entry) => entry.profileId === moved)).toMatchObject({ status: "diverged", reason: "page_mismatch" });
    expect(resumed.followers.find((entry) => entry.profileId === kept)?.status).toBe("in_sync");

    await person(leader, clickSubmit(tab));
    await waitFor(async () => (await follower(kept)).lastAction?.kind === "click", "the click after resume");
    expect((await follower(moved)).lastAction).toBeNull();

    const resynced = await postJson<SyncState>(harness.base, `/api/sync/followers/${moved}/resync`);
    expect(resynced.followers.find((entry) => entry.profileId === moved)?.status).toBe("in_sync");
  });

  // The follower diverges on a leader file chooser, then the leader works in a new tab.
  async function divergeThenLeaderTab(): Promise<{ leader: string; id: string; leaderTab: string; url: string }> {
    const id = await launched("Follower", "hidden");
    const { leader, tab } = await startSync([id]);
    await person(leader, [{ kind: "fileChooser", seq: 0, at: Date.now(), tab }]);
    await waitFor(async () => (await follower(id)).status === "diverged", "the divergence");
    const url = `${PAGE}?tab=2`;
    // A new leader window, so its tab is the active leader tab.
    const opened = (await controller(leader).call("newTab", { url })).tab.id;
    const at = Date.now();
    await person(leader, [
      { kind: "tab", type: "opened", seq: 0, at, tab: opened, windowId: "w1", openerTab: null, cause: "user" },
      { kind: "navigation", seq: 0, at: at + 10, tab: opened, url, transition: "typed", initiator: "browser" },
    ]);
    await new Promise((resolve) => setTimeout(resolve, 300));
    return { leader, id, leaderTab: opened, url };
  }

  it("D8, D15: Resync opens a follower tab for the leader's new tab and returns to in_sync there", async () => {
    const { leader, id, leaderTab, url } = await divergeThenLeaderTab();
    const firstTab = (await controller(id).call("listTabs", {})).tabs[0]!.id;
    const resynced = await postJson<SyncState>(harness.base, `/api/sync/followers/${id}/resync`);
    expect(resynced.followers[0]).toMatchObject({ status: "in_sync", reason: null });
    const { tabs } = await controller(id).call("listTabs", {});
    expect(tabs).toHaveLength(2);
    expect(tabs.find((entry) => entry.id === firstTab)?.url).toBe(PAGE);
    expect(tabs.find((entry) => entry.id !== firstTab)?.url).toBe(url);

    await person(leader, clickSubmit(leaderTab));
    await waitFor(async () => (await follower(id)).lastAction?.kind === "click", "the click on the new tab");
    expect((await follower(id)).status).toBe("in_sync");
  });

  it("D8, D15: Resume maps the leader's new tab to the tab the person opened by hand", async () => {
    const { leader, id, leaderTab, url } = await divergeThenLeaderTab();
    const unopened = await postJson<SyncState>(harness.base, `/api/sync/followers/${id}/resume`);
    expect(unopened.followers[0]).toMatchObject({ status: "diverged", reason: "tab_missing" });

    const byHand = (await controller(id).call("newTab", { url, window: false })).tab.id;
    const calls = recordCalls(id);
    const resumed = await postJson<SyncState>(harness.base, `/api/sync/followers/${id}/resume`);
    expect(resumed.followers[0]).toMatchObject({ status: "in_sync", reason: null });
    expect((await controller(id).call("listTabs", {})).tabs).toHaveLength(2);
    expect(calls.some((entry) => entry.method === "navigate")).toBe(false);

    await person(leader, clickSubmit(leaderTab));
    await waitFor(async () => (await follower(id)).lastAction?.kind === "click", "the click on the hand-opened tab");
    expect(calls.some((entry) => entry.method === "listFrames" && (entry.params as { tab?: string }).tab === byHand)).toBe(true);
    expect((await follower(id)).status).toBe("in_sync");
  });

  it("D18, D20: stop leaves every profile running and sets the dialog policy back to show", async () => {
    const id = await launched("Follower", "hidden");
    const calls = recordCalls(id);
    const { leader } = await startSync([id]);
    const policies = () => calls.filter((entry) => entry.method === "setDialogPolicy").map((entry) => (entry.params as { action: string }).action);
    expect(policies()).toContain("accept");
    const stopped = await postJson<SyncState>(harness.base, "/api/sync/stop");
    expect(stopped).toMatchObject({ state: "idle", ended: { reason: "stopped" } });
    expect(policies().at(-1)).toBe("show");
    expect(harness.sessions.get(leader)).toBeDefined();
    expect(harness.sessions.get(id)).toBeDefined();
    expect(harness.sync.guardInput(id)).toBeUndefined();
  });

  it("D19: a leader stop ends the sync with leader_stopped; a follower stop gives error session_stopped", async () => {
    const [first, second] = [await launched("First", "hidden"), await launched("Second", "hidden")];
    const { leader } = await startSync([first, second]);
    await postJson(harness.base, `/api/profiles/${second}/stop`);
    expect(await follower(second)).toMatchObject({ status: "error", reason: "session_stopped" });
    expect((await follower(first)).status).toBe("in_sync");
    await postJson(harness.base, `/api/profiles/${leader}/stop`);
    const ended = await harness.sync.state();
    expect(ended).toMatchObject({ state: "idle", ended: { reason: "leader_stopped" } });
    expect(harness.sessions.get(first)).toBeDefined();
  });

  it("Retry launches a stopped follower again with its display and returns it to in_sync", async () => {
    const id = await launched("Stopped", "hidden");
    await startSync([id]);
    await postJson(harness.base, `/api/profiles/${id}/stop`);
    expect(await follower(id)).toMatchObject({ status: "error", reason: "session_stopped" });
    const retried = await requestJson<SyncState>(harness.base, "POST", `/api/sync/followers/${id}/resync`);
    expect(retried.status).toBe(200);
    expect(harness.sessions.get(id)?.display).toBe("hidden");
    await waitFor(async () => (await follower(id)).status === "in_sync", "the relaunched follower");
  });

  it("answers 409 tab_hidden for the picture of a mapped tab behind another tab", async () => {
    const id = await launched("Tabbed", "hidden");
    await startSync([id]);
    // Input to a background tab makes it the active tab, as a person's click on the tab strip.
    const { tab } = await controller(id).call("newTab", { url: "https://site.test/other", window: false });
    await controller(id).pointAt({ kind: "move", x: 50, y: 50, tab: tab.id });
    const shot = await fetch(`${harness.base}/api/sync/followers/${id}/picture`);
    expect(shot.status).toBe(409);
    expect(await shot.json()).toMatchObject({ code: "tab_hidden" });
  });

  it("D13: a hidden follower restarted by Show stays in the sync after its page check", async () => {
    const id = await launched("Shown", "hidden");
    await startSync([id]);
    await postJson(harness.base, `/api/profiles/${id}/show`);
    await waitFor(async () => (await follower(id)).display === "visible" && (await follower(id)).status === "in_sync", "the shown follower");
    expect(harness.sync.roleOf(id)).toBe("follower");
  });

  it("D20: a leader file chooser makes every follower diverged unsupported_action", async () => {
    const [first, second] = [await launched("First", "hidden"), await launched("Second", "hidden")];
    const { leader, tab } = await startSync([first, second]);
    await person(leader, [{ kind: "fileChooser", seq: 0, at: Date.now(), tab }]);
    for (const id of [first, second]) {
      await waitFor(async () => (await follower(id)).status === "diverged", `the divergence of ${id}`);
      expect((await follower(id)).reason).toBe("unsupported_action");
    }
  });

  it("D11: redacted leader keys reach no follower and set the password notice", async () => {
    const id = await launched("Follower", "hidden");
    const calls = recordCalls(id);
    const { leader, tab } = await startSync([id]);
    const at = Date.now();
    await person(leader, [
      { kind: "redacted", seq: 0, at, tab },
      { kind: "redacted", seq: 0, at: at + 90, tab },
    ]);
    await waitFor(async () => (await harness.sync.state()).passwordNoticeAt !== null, "the password notice");
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(calls.filter((entry) => entry.method === "dispatchGesture")).toEqual([]);
    expect((await follower(id)).lastAction).toBeNull();
  });

  it("D16: Send text previews one variant per profile and types it where an editable element holds focus", async () => {
    const id = await launched("Follower", "hidden");
    const { leader } = await startSync([id]);
    const preview = await postJson<TextPreviewDto>(harness.base, "/api/sync/text/preview", { text: "{Hi|Hello} {profile}" });
    expect(preview.variants).toEqual([
      { profileId: leader, name: "Leader", text: "Hi Leader" },
      { profileId: id, name: "Follower", text: "Hi Follower" },
    ]);

    const box = (await inspect(controller(id), SEARCH)).box!;
    await controller(id).pointAt({ kind: "click", x: box.x + 20, y: box.y + box.height / 2, button: "left" });
    const sent = await postJson<SendTextResultDto>(harness.base, "/api/sync/text", {
      variants: preview.variants.map(({ profileId, text }) => ({ profileId, text })),
    });
    expect(sent.results).toEqual([
      { profileId: leader, ok: false, code: "text_input_unavailable" },
      { profileId: id, ok: true },
    ]);
    expect((await inspect(controller(id), SEARCH)).value).toBe("Hi Follower");
  });
});

async function waitFor(check: () => Promise<boolean>, what: string, timeoutMs = 10000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (!(await check())) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}
