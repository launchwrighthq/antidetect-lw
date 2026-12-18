// The follower status rules of 2.8 (window-synchronizer spec D19).

import { describe, expect, it } from "vitest";
import type { EngineController } from "@antidetect/mcp";
import { createFollowerRunner, type FollowerRunnerDeps } from "../../src/sync/followerRunner.ts";
import type { SyncAction } from "../../src/sync/syncTypes.ts";
import { mulberry32, startFakeProfile, until, type FakeProfile } from "./syncHarness.ts";

function key(at: number): SyncAction {
  return { kind: "key", at, leaderTab: "L1", key: "Escape", modifiers: [] };
}

function runner(profile: FakeProfile, extra: Partial<FollowerRunnerDeps> = {}) {
  const r = createFollowerRunner({
    profileId: "p1",
    name: "Profile 1",
    controller: profile.controller,
    random: mulberry32(9),
    jitter: () => ({ minMs: 0, maxMs: 0 }),
    leaderUrl: () => "https://site.test/",
    leaderTab: () => "L1",
    onChange: () => {},
    ...extra,
  });
  r.mapTab("L1", profile.firstTab);
  return r;
}

class CodedError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
  }
}

function failingKeyboard(controller: EngineController, code: string): EngineController {
  return { ...controller, keyboard: async () => Promise.reject(new CodedError(code, `keyboard failed with ${code}`)) };
}

describe("follower status", () => {
  it("is in_sync with an empty queue after a passed action", async () => {
    const profile = await startFakeProfile(1);
    const r = runner(profile);
    expect(r.snapshot()).toEqual({ profileId: "p1", name: "Profile 1", status: "in_sync", reason: null, detail: null, queued: 0, lagMs: 0, lastAction: null });
    r.enqueue(key(Date.now()));
    await until(() => r.snapshot().lastAction !== null && r.snapshot().queued === 0, "the key");
    expect(r.snapshot()).toMatchObject({ status: "in_sync", lastAction: { kind: "key" } });
  });

  it("is lagging when the oldest action waits over 5 s past its planned start, and in_sync once it catches up", async () => {
    const profile = await startFakeProfile(2);
    let clock = 1000;
    let release = (): void => {};
    const r = runner(profile, {
      now: () => clock,
      sleep: () => new Promise<void>((resolve) => (release = resolve)),
      jitter: () => ({ minMs: 100, maxMs: 100 }),
    });
    r.enqueue(key(1000));
    expect(r.snapshot().status).toBe("in_sync");
    clock = 6000;
    expect(r.snapshot().status).toBe("in_sync");
    clock = 6200;
    expect(r.snapshot()).toMatchObject({ status: "lagging", queued: 1, lagMs: 5100 });
    release();
    await until(() => r.snapshot().queued === 0 && r.snapshot().lastAction !== null, "the catch-up");
    expect(r.snapshot().status).toBe("in_sync");
  });

  it("is lagging with more than 10 actions waiting", async () => {
    const profile = await startFakeProfile(3);
    const clock = 1000;
    const r = runner(profile, { now: () => clock, sleep: () => new Promise<void>(() => {}), jitter: () => ({ minMs: 3000, maxMs: 3000 }) });
    for (let index = 0; index < 10; index += 1) r.enqueue(key(1000));
    expect(r.snapshot()).toMatchObject({ status: "in_sync", queued: 10 });
    r.enqueue(key(1000));
    expect(r.snapshot()).toMatchObject({ status: "lagging", queued: 11 });
    r.clear();
    expect(r.snapshot()).toMatchObject({ status: "in_sync", queued: 0 });
  });

  it("is diverged with its reason, and drops the queue", async () => {
    const profile = await startFakeProfile(4);
    const r = runner(profile, { sleep: () => new Promise<void>(() => {}), jitter: () => ({ minMs: 9000, maxMs: 9000 }) });
    r.enqueue(key(Date.now()));
    r.diverge("focus_lost", "the field lost focus");
    expect(r.snapshot()).toMatchObject({ status: "diverged", reason: "focus_lost", detail: "the field lost focus", queued: 0 });
  });

  it("is error for an engine code outside 2.8, a timeout and a stopped session", async () => {
    const cases: Array<[string, string]> = [["internal", "engine_error"], ["timeout", "timeout"], ["not_launched", "session_stopped"]];
    for (const [code, reason] of cases) {
      const profile = await startFakeProfile(5);
      const r = runner(profile, { controller: failingKeyboard(profile.controller, code) });
      r.enqueue(key(Date.now()));
      await until(() => r.snapshot().status === "error", `the ${code} error`);
      expect(r.snapshot()).toMatchObject({ status: "error", reason });
    }
    const profile = await startFakeProfile(6);
    const r = runner(profile);
    r.markError("session_stopped", "the profile stopped");
    expect(r.snapshot()).toMatchObject({ status: "error", reason: "session_stopped", detail: "the profile stopped" });
  });

  it("maps a refused tab and a failed focus to a divergence, not an error", async () => {
    const profile = await startFakeProfile(7);
    const r = runner(profile, { controller: failingKeyboard(profile.controller, "text_input_unavailable") });
    r.enqueue(key(Date.now()));
    await until(() => r.snapshot().status === "diverged", "the divergence");
    expect(r.snapshot().reason).toBe("focus_lost");

    const unmapped = runner(profile);
    unmapped.enqueue({ ...key(Date.now()), leaderTab: "L9" });
    await until(() => unmapped.snapshot().status === "diverged", "tab_missing");
    expect(unmapped.snapshot().reason).toBe("tab_missing");
  });

  it("diverges every follower on a leader file chooser and ignores a redacted key", async () => {
    const profile = await startFakeProfile(8);
    const r = runner(profile);
    r.enqueue({ kind: "redacted", at: Date.now(), leaderTab: "L1" });
    expect(r.snapshot()).toMatchObject({ status: "in_sync", queued: 0 });
    r.enqueue({ kind: "unsupported", at: Date.now(), leaderTab: "L1", what: "fileChooser" });
    expect(r.snapshot()).toMatchObject({ status: "diverged", reason: "unsupported_action" });
  });
});
