// A warm-up or bulk launch and stop carry their own via into the activity
// events that the session manager records (team-sharing spec 2.11).

import { describe, expect, it } from "vitest";
import type { SessionManager } from "../../src/sessionManager.ts";
import { activityViaOverride, sessionsWithVia } from "../../src/team/activityVia.ts";

describe("sessionsWithVia", () => {
  it("marks launch and stop with the via and leaves other calls unmarked", async () => {
    const seen: Array<[string, string | undefined]> = [];
    const sessions = {
      launch: async () => void seen.push(["launch", activityViaOverride()]),
      stop: async () => void seen.push(["stop", activityViaOverride()]),
      get: () => {
        seen.push(["get", activityViaOverride()]);
        return undefined;
      },
    } as unknown as SessionManager;
    const warmup = sessionsWithVia(sessions, "warmup");
    await warmup.launch("p1");
    await warmup.stop("p1");
    warmup.get("p1");
    await sessions.launch("p1");
    expect(seen).toEqual([
      ["launch", "warmup"],
      ["stop", "warmup"],
      ["get", undefined],
      ["launch", undefined],
    ]);
  });
});
