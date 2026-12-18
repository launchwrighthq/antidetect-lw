// The restore set and the Stop all reply (stop-all-restore spec 2.2 and 2.3).

import type { LaunchDisplay } from "./launchDisplay.ts";

// stop_all: saved by POST /api/running/stop. core_stop: saved at a core start from
// the running record that the last core left.
export const RESTORE_CAUSES = ["stop_all", "core_stop"] as const;
export type RestoreCause = (typeof RESTORE_CAUSES)[number];

export interface RestoreSetProfile {
  id: string;
  name: string;
  display: LaunchDisplay;
}

// GET /api/restore-set answers this, or null when no set holds a live profile.
// profiles are in launch order.
export interface RestoreSet {
  savedAt: string;
  cause: RestoreCause;
  profiles: RestoreSetProfile[];
}

// POST /api/running/stop. saved counts the profiles of the new restore set.
export interface StopAllAck {
  batchId: string;
  saved: number;
}

// POST /api/restore-set/launch.
export interface RestoreLaunchAck {
  batchId: string;
}

// The origin that the UI client names on every request with this header. A
// launch with the "ui" origin enters the running record (spec D10, D12).
export const VIA_HEADER_NAME = "x-antidetect-via";
export type LaunchOrigin = "ui";
