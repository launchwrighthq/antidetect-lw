// The leader readInputEvents loop on the fake engine (window-synchronizer spec 2.3, D2).

import { describe, expect, it } from "vitest";
import type { InputEvent } from "@antidetect/contracts";
import { startLeaderReader } from "../../src/sync/leaderReader.ts";
import { startFakeProfile, until } from "./syncHarness.ts";

describe("startLeaderReader", () => {
  it("hands fakePersonInput events over in order, and ends with leader_stopped when the capture stops", async () => {
    const leader = await startFakeProfile(1);
    await leader.controller.call("startInputCapture", {});
    const seen: InputEvent[] = [];
    const ends: Array<{ reason: string; error?: unknown }> = [];
    const reader = startLeaderReader({
      controller: leader.controller,
      waitMs: 2000,
      onEvents: (events) => seen.push(...events),
      onEnd: (reason, error) => ends.push({ reason, error }),
    });
    leader.engine.appendPersonInput([
      { kind: "key", at: 1, tab: leader.firstTab, type: "down", key: "a", code: "KeyA", modifiers: [], text: "a" },
      { kind: "key", at: 2, tab: leader.firstTab, type: "up", key: "a", code: "KeyA", modifiers: [], text: "" },
    ]);
    await until(() => seen.length === 2, "the first two events");
    leader.engine.appendPersonInput([{ kind: "redacted", at: 3, tab: leader.firstTab }]);
    await until(() => seen.length === 3, "the third event");
    expect(seen.map((event) => [event.seq, event.kind])).toEqual([[1, "key"], [2, "key"], [3, "redacted"]]);

    await leader.controller.call("stopInputCapture", {});
    await until(() => ends.length === 1, "the end");
    expect(ends[0]).toEqual({ reason: "leader_stopped", error: undefined });
    await reader.stop();
  });

  it("ends with the error when the capture never started", async () => {
    const leader = await startFakeProfile(2);
    const ends: Array<{ reason: string; error?: unknown }> = [];
    startLeaderReader({ controller: leader.controller, waitMs: 100, onEvents: () => {}, onEnd: (reason, error) => ends.push({ reason, error }) });
    await until(() => ends.length === 1, "the end");
    expect(ends[0]!.reason).toBe("leader_stopped");
    expect((ends[0]!.error as { code?: string }).code).toBe("capture_not_started");
  });

  it("reports nothing after stop", async () => {
    const leader = await startFakeProfile(3);
    await leader.controller.call("startInputCapture", {});
    const seen: InputEvent[] = [];
    let ended = false;
    const reader = startLeaderReader({ controller: leader.controller, waitMs: 300, onEvents: (events) => seen.push(...events), onEnd: () => (ended = true) });
    await reader.stop();
    leader.engine.appendPersonInput([{ kind: "redacted", at: 1, tab: leader.firstTab }]);
    await leader.controller.call("stopInputCapture", {});
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(seen).toEqual([]);
    expect(ended).toBe(false);
  });
});
