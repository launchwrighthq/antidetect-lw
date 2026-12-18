// The scheduled jobs of spec 2.2 (D15). The scheduler runs each one on one
// replica per interval; each job deletes objects before rows, so a failed run
// leaves rows that the next run finds again.
import type { ServerContext } from "../context.ts";
import type { ScheduledJob } from "../scheduler.ts";
import { pruneRevisions } from "./revisionPruning.ts";
import { cleanUploads } from "./uploadCleanup.ts";
import { expireEvents } from "./logRetention.ts";
import { purgeProfiles } from "./profilePurge.ts";

export function scheduledJobs(_ctx: ServerContext): ScheduledJob[] {
  return [
    { name: "revision-pruning", run: pruneRevisions },
    { name: "upload-cleanup", run: cleanUploads },
    { name: "log-retention", run: expireEvents },
    { name: "profile-purge", run: purgeProfiles },
  ];
}
