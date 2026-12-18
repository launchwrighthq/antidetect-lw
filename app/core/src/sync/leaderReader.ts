// The readInputEvents loop on the leader (window-synchronizer spec 2.3, 2.12,
// D2). Each read waits up to waitMs for the next event above the cursor. A
// failed read or a stopped capture ends the sync with leader_stopped.

import type { InputEvent } from "@antidetect/contracts";
import type { EngineController } from "@antidetect/mcp";

export const LEADER_WAIT_MS = 25000;

export interface LeaderReaderOptions {
  controller: EngineController;
  waitMs?: number;
  onEvents: (events: InputEvent[]) => void;
  onEnd: (reason: "leader_stopped", error?: unknown) => void;
}

export interface LeaderReader {
  stop(): Promise<void>;
}

export function startLeaderReader(options: LeaderReaderOptions): LeaderReader {
  const waitMs = options.waitMs ?? LEADER_WAIT_MS;
  let stopped = false;

  async function loop(): Promise<void> {
    let since = 0;
    for (;;) {
      let result;
      try {
        result = await options.controller.call("readInputEvents", { since, waitMs });
      } catch (error) {
        // After stop(), the read that was in flight ends with the capture.
        if (!stopped) options.onEnd("leader_stopped", error);
        return;
      }
      if (stopped) return;
      since = result.cursor;
      if (result.events.length > 0) options.onEvents(result.events);
      if (!result.capturing) {
        if (!stopped) options.onEnd("leader_stopped");
        return;
      }
    }
  }

  // A failed read ends the loop through onEnd.
  void loop();
  return {
    // Returns at once: the read in flight may wait up to waitMs, and its
    // answer is dropped.
    stop() {
      stopped = true;
      return Promise.resolve();
    },
  };
}
