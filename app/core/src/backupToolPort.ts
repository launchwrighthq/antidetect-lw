// The backup port of the agent tools backup_profile, list_backups and
// backup_job (live-backup spec 2.6). It calls the functions of
// POST /api/profiles/:id/backups, GET /api/backups and GET /api/transfer-jobs/:id,
// so a tool answers the same codes as a route.

import type { BackupToolEntry } from "@antidetect/contracts";
import type { BackupPort } from "@antidetect/mcp";
import type { CoreApi } from "./coreApi.ts";
import type { ProfileBackup } from "./dto.ts";

export interface BackupToolDeps {
  // A getter, because buildCore makes the core context after the dispatcher.
  api: () => Pick<CoreApi, "backUpNow" | "listBackups" | "transferJob">;
}

// A backup from before the live mark reads live false (spec 2.8).
function toolEntry(backup: ProfileBackup & { live?: boolean }): BackupToolEntry {
  const { id, profileId, profileName, kind, size, createdAt } = backup;
  return { id, profileId, profileName, kind, live: backup.live ?? false, size, createdAt };
}

export function backupToolPort(deps: BackupToolDeps): BackupPort {
  return {
    backUp: async (profileId) => (await deps.api().backUpNow(profileId)).job,
    list: async (profileId) => deps.api().listBackups(profileId).map(toolEntry),
    job: async (jobId) => deps.api().transferJob(jobId),
  };
}
