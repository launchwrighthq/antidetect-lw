// Where a follower presses and when it types (window-synchronizer spec 2.4,
// 2.5, D3, D8). A press on an element that takes no input lands on that
// element itself, and a text run never goes into a field that the leader did
// not type into.

import { describe, expect, it } from "vitest";
import type { TargetDescriptor } from "@antidetect/contracts";
import { createFollowerRunner, type FollowerRunner } from "../../src/sync/followerRunner.ts";
import type { SyncAction, TextAction } from "../../src/sync/syncTypes.ts";
import { descriptor, mulberry32, PAGE_URL, startFakeProfile, until, type FakeProfile } from "./syncHarness.ts";

const FORM_URL = `${PAGE_URL}form`;

const BODY: TargetDescriptor = descriptor({
  frameUrl: FORM_URL, role: null, name: null, tag: "body", text: null, cssPath: "body", box: { x: 0, y: 0, width: 1280, height: 720 }, editable: false,
});
// A password input has no implicit role, so the probe gives it none.
const PASSWORD = descriptor({ frameUrl: FORM_URL, role: null, name: null, id: "in-e6", cssPath: "#in-e6", box: { x: 16, y: 312, width: 320, height: 40 } });
const EMAIL = descriptor({ frameUrl: FORM_URL, name: "Email", id: "in-e5", cssPath: "#in-e5", box: { x: 16, y: 240, width: 320, height: 40 } });

interface Follower {
  profile: FakeProfile;
  runner: FollowerRunner;
  done: number;
}

async function follower(seed: number): Promise<Follower> {
  const profile = await startFakeProfile(seed, FORM_URL);
  const state: Follower = { profile, runner: undefined as unknown as FollowerRunner, done: 0 };
  state.runner = createFollowerRunner({
    profileId: `p${seed}`,
    name: `Profile ${seed}`,
    controller: profile.controller,
    random: mulberry32(200 + seed),
    jitter: () => ({ minMs: 0, maxMs: 0 }),
    leaderUrl: () => FORM_URL,
    leaderTab: () => "L1",
    onChange: () => {},
    onActionStart: () => {
      state.done += 1;
    },
    targetTimeoutMs: 500,
    pageTimeoutMs: 1000,
  });
  state.runner.mapTab("L1", profile.firstTab);
  return state;
}

async function replay(state: Follower, actions: SyncAction[]): Promise<void> {
  const before = state.done;
  for (const action of actions) state.runner.enqueue(action);
  await until(() => state.done >= before + actions.length && state.runner.snapshot().queued === 0, "the replay");
  await new Promise((resolve) => setTimeout(resolve, 50));
}

function click(target: TargetDescriptor): SyncAction {
  return { kind: "click", at: Date.now(), leaderTab: "L1", button: "left", modifiers: [], target };
}

function text(focus: TextAction["focus"], value: string, target: TargetDescriptor | null = null): SyncAction {
  return { kind: "text", at: Date.now(), leaderTab: "L1", text: value, focus, target };
}

function clickRefs(profile: FakeProfile): Array<string | undefined> {
  return profile.engine.inputEvents
    .filter((event) => event.gesture?.type === "pointer" && event.gesture.pointer.kind === "click")
    .map((event) => event.ref);
}

function typedTexts(profile: FakeProfile): string[] {
  return profile.engine.inputEvents
    .filter((event) => event.gesture?.type === "keys")
    .map((event) => (event.gesture as { keys: { strokes: Array<{ key: string }> } }).keys.strokes.map((stroke) => stroke.key).join(""));
}

describe("follower press point", () => {
  it("presses body itself for a leader click on the page background, on no control, in every seed", async () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const state = await follower(seed);
      await replay(state, [click(BODY)]);
      expect(clickRefs(state.profile)).toEqual([undefined]);
      expect(state.runner.snapshot().status).toBe("in_sync");
    }
  });

  it("diverges with unsupported_action and opens no popup for a leader click on a select", async () => {
    const state = await follower(12);
    const country = descriptor({ frameUrl: FORM_URL, role: "combobox", name: "Country", tag: "select", id: "in-e9", cssPath: "#in-e9", editable: false });
    await replay(state, [click(country)]);
    expect(state.runner.snapshot()).toMatchObject({ status: "diverged", reason: "unsupported_action" });
    expect(clickRefs(state.profile)).toEqual([]);
  });

  it("skips a hover on body with no divergence", async () => {
    const state = await follower(6);
    await replay(state, [{ kind: "hover", at: Date.now(), leaderTab: "L1", target: BODY }]);
    expect(state.runner.snapshot()).toMatchObject({ status: "in_sync", reason: null });
  });
});

describe("follower focus check before a text run", () => {
  it("diverges with focus_lost and types nothing when a password field holds focus after a click on no field", async () => {
    const state = await follower(7);
    await replay(state, [click(PASSWORD)]);
    expect(clickRefs(state.profile)).toEqual(["e6"]);
    await replay(state, [text("none", "XYZ")]);
    expect(state.runner.snapshot()).toMatchObject({ status: "diverged", reason: "focus_lost" });
    expect(typedTexts(state.profile)).toEqual([]);
  });

  it("types a run of focus none when no text field holds focus", async () => {
    const state = await follower(8);
    await replay(state, [click(BODY), text("none", "k")]);
    expect(state.runner.snapshot().status).toBe("in_sync");
    expect(typedTexts(state.profile)).toEqual(["k"]);
  });

  it("types a run of focus unknown into a focused text field, and diverges with no text field focused", async () => {
    const typed = await follower(9);
    await replay(typed, [click(EMAIL), text("unknown", "me@example.com")]);
    expect(typed.runner.snapshot().status).toBe("in_sync");
    expect(typedTexts(typed.profile)).toEqual(["me@example.com"]);

    const blank = await follower(10);
    await replay(blank, [click(BODY), text("unknown", "me@example.com")]);
    expect(blank.runner.snapshot()).toMatchObject({ status: "diverged", reason: "focus_lost" });
    expect(typedTexts(blank.profile)).toEqual([]);
  });

  it("diverges a run of focus unknown when a password field holds focus", async () => {
    const state = await follower(11);
    await replay(state, [click(PASSWORD), text("unknown", "secret")]);
    expect(state.runner.snapshot()).toMatchObject({ status: "diverged", reason: "focus_lost" });
    expect(typedTexts(state.profile)).toEqual([]);
  });
});
