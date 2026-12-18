// The via of the activity events that a warm-up run or a bulk action causes
// (team-sharing spec 2.11). Those launches and stops run through the session
// manager outside the request that started them, so the team activity reads
// this override before the request actor's own via.

import { AsyncLocalStorage } from "node:async_hooks";
import type { ActivityVia } from "@antidetect/contracts";
import type { SessionManager } from "../sessionManager.ts";

const viaOverride = new AsyncLocalStorage<ActivityVia>();

export function activityViaOverride(): ActivityVia | undefined {
  return viaOverride.getStore();
}

// The session manager with launch and stop marked with via, for one caller.
export function sessionsWithVia(sessions: SessionManager, via: ActivityVia): SessionManager {
  return {
    ...sessions,
    launch: (...args) => viaOverride.run(via, () => sessions.launch(...args)),
    stop: (...args) => viaOverride.run(via, () => sessions.stop(...args)),
  };
}
