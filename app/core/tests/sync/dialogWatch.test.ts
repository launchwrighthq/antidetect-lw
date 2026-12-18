// The dialog outcome check (window-synchronizer spec 2.8, D20).

import { describe, expect, it } from "vitest";
import type { DialogAction } from "@antidetect/contracts";
import { createDialogWatch } from "../../src/sync/dialogWatch.ts";
import { PAGE_URL, startFakeProfile, type FakeProfile } from "./syncHarness.ts";

const FORM = `${PAGE_URL}form`;

async function profile(seed: number, action: DialogAction): Promise<FakeProfile> {
  const p = await startFakeProfile(seed, FORM);
  await p.controller.call("setDialogPolicy", { action, minDelayMs: 0, maxDelayMs: 0, tab: p.firstTab });
  return p;
}

// e13 opens a prompt and e12 an alert on the form fixture.
async function press(p: FakeProfile, ref: "e12" | "e13"): Promise<void> {
  await p.controller.call("click", { ref, humanInput: false, tab: p.firstTab });
}

describe("createDialogWatch", () => {
  it("diverges a follower whose dialog outcome differs from the leader's, and only that one", async () => {
    const leader = await profile(1, "dismiss");
    const accepting = await profile(2, "accept");
    const dismissing = await profile(3, "dismiss");
    const diverged: Array<[string, string]> = [];
    const watch = createDialogWatch({
      leader: leader.controller,
      followers: () => [{ profileId: "a", controller: accepting.controller }, { profileId: "d", controller: dismissing.controller }],
      onDiverge: (id, detail) => diverged.push([id, detail]),
    });
    await watch.poll();
    await press(leader, "e13");
    await press(accepting, "e13");
    await press(dismissing, "e13");
    await watch.poll();
    expect(diverged).toEqual([["a", "a prompt dialog was accepted here and dismissed in the leader"]]);
    await watch.poll();
    expect(diverged).toHaveLength(1);
  });

  it("ignores a follower dialog of another type, and waits for a leader dialog that comes later", async () => {
    const leader = await profile(4, "dismiss");
    const follower = await profile(5, "accept");
    const diverged: string[] = [];
    const watch = createDialogWatch({
      leader: leader.controller,
      followers: () => [{ profileId: "f", controller: follower.controller }],
      onDiverge: (id) => diverged.push(id),
    });
    await press(follower, "e12");
    await press(leader, "e13");
    await watch.poll();
    expect(diverged).toEqual([]);

    await press(follower, "e13");
    await watch.poll();
    expect(diverged).toEqual(["f"]);
  });

  it("compares a follower dialog read before the leader dialog once the leader dialog arrives", async () => {
    const leader = await profile(6, "dismiss");
    const follower = await profile(7, "accept");
    const diverged: string[] = [];
    const watch = createDialogWatch({
      leader: leader.controller,
      followers: () => [{ profileId: "f", controller: follower.controller }],
      onDiverge: (id) => diverged.push(id),
    });
    await press(follower, "e13");
    await watch.poll();
    expect(diverged).toEqual([]);
    await press(leader, "e13");
    await watch.poll();
    expect(diverged).toEqual(["f"]);
  });
});
