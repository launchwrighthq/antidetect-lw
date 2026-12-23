// The backup port of the agent backup and transfer tools. It calls the functions
// of POST /api/profiles/:id/backups, GET /api/backups, POST /api/profiles/:id/export,
// POST /api/profiles/import and GET /api/transfer-jobs/:id, so a tool answers the
// same codes as a route.

import { createReadStream } from "node:fs";
import type { BackupToolEntry } from "@antidetect/contracts";
import type { BackupPort } from "@antidetect/mcp";
import type { CoreApi } from "./coreApi.ts";
import type { ProfileBackup } from "./dto.ts";

export interface BackupToolDeps {
  // A getter, because buildCore makes the core context after the dispatcher.
  api: () => Pick<CoreApi, "backUpNow" | "listBackups" | "transferJob" | "exportProfile" | "importArchive">;
}

// A backup from before the live mark reads live false.
function toolEntry(backup: ProfileBackup & { live?: boolean }): BackupToolEntry {
  const { id, profileId, profileName, kind, size, createdAt } = backup;
  return { id, profileId, profileName, kind, live: backup.live ?? false, size, createdAt };
}

export function backupToolPort(deps: BackupToolDeps): BackupPort {
  return {
    backUp: async (profileId) => (await deps.api().backUpNow(profileId)).job,
    list: async (profileId) => deps.api().listBackups(profileId).map(toolEntry),
    job: async (jobId) => deps.api().transferJob(jobId),
    exportProfile: async (profileId, request) => (await deps.api().exportProfile(profileId, request)).job,
    // The file streams as the multipart route streams its file part. A preview
    // stops reading early, so the stream closes after each answer.
    importFile: async (path, request) => {
      const file = createReadStream(path);
      try {
        return await deps.api().importArchive({ ...request, file });
      } finally {
        file.destroy();
      }
    },
  };
}
