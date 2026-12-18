// The backup tools of live-backup spec 2.6 (D6). They call the core functions of
// POST /api/profiles/:id/backups, GET /api/backups and GET /api/transfer-jobs/:id.
// A backup also takes a stopped profile, so these tools carry their own profile
// argument. No tool restores, exports or deletes a backup (spec 1.5).

import type { McpToolDefinition } from "./mcpSchema.ts";

export const BACKUP_TOOL_NAMES = ["backup_profile", "list_backups", "backup_job"] as const;

export type BackupToolName = (typeof BACKUP_TOOL_NAMES)[number];

export type BackupJobState = "running" | "done" | "failed" | "skipped";

// The TransferJob of profile-backup-transfer spec 2.13. error holds the code,
// such as disk_full or live_copy_torn, or a message.
export interface BackupToolJob {
  id: string;
  kind: "export" | "backup" | "restore";
  profileId: string;
  state: BackupJobState;
  bytesDone: number;
  bytesTotal: number;
  path: string | null;
  size: number | null;
  error: string | null;
  startedAt: string;
  finishedAt: string | null;
}

// One backup of list_backups: no path and no key.
export interface BackupToolEntry {
  id: string;
  profileId: string;
  profileName: string;
  kind: "scheduled" | "manual" | "before-restore";
  live: boolean;
  size: number;
  createdAt: string;
}

export interface BackupProfileToolResult {
  job: BackupToolJob;
}

export interface ListBackupsToolResult {
  backups: BackupToolEntry[];
}

const ERRORS = "Errors pass on as the core answers them, such as profile_busy, profile_ephemeral and disk_full. A failed job carries its code in error, such as live_copy_torn.";

const backupProfileProperty = {
  profile: {
    type: "string",
    description:
      "A profile id or exact name, running or stopped. Omit it to use the profile of the call. No match, or a name that two or more profiles share, fails with invalid_argument.",
  },
} as const;

export const backupTools: readonly McpToolDefinition[] = [
  {
    name: "backup_profile",
    description:
      "Start a backup of the profile into the backup folder of the core, as Back up now does. A running profile backs up live and keeps running. " +
      "Returns { job } with state running at once: read it with backup_job until state is done or failed. " +
      ERRORS,
    inputSchema: { type: "object", properties: { ...backupProfileProperty }, additionalProperties: false },
  },
  {
    name: "list_backups",
    description:
      "List the backups of the profile, newest first. Returns { backups }: each with id, profileId, profileName, kind (scheduled, manual or before-restore), live, size in bytes and createdAt. No path and no key.",
    inputSchema: { type: "object", properties: { ...backupProfileProperty }, additionalProperties: false },
  },
  {
    name: "backup_job",
    description:
      "Read a backup job by its id from backup_profile. Returns the job: id, kind, profileId, state (running, done, failed or skipped), bytesDone, bytesTotal, path, size, error, startedAt and finishedAt. A failed job names its code in error. An unknown id fails with not_found.",
    inputSchema: {
      type: "object",
      properties: { job: { type: "string", description: "The job id that backup_profile returned." } },
      required: ["job"],
      additionalProperties: false,
    },
  },
];
