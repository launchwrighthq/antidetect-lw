// The backup and transfer tools. They call the core functions of
// POST /api/profiles/:id/backups, GET /api/backups, POST /api/profiles/:id/export,
// POST /api/profiles/import and GET /api/transfer-jobs/:id. They take a stopped
// profile too, so they carry their own profile argument, and import_profile takes
// none. No tool restores or deletes a backup.

import type { McpToolDefinition } from "./mcpSchema.ts";

export const BACKUP_TOOL_NAMES = ["backup_profile", "list_backups", "backup_job", "export_profile", "import_profile"] as const;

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
      "Read a backup or export job by its id from backup_profile or export_profile. Returns the job: id, kind (backup or export), profileId, state (running, done, failed or skipped), bytesDone, bytesTotal, path, size, error, startedAt and finishedAt. " +
      "Call it about once a second until state is done or failed. A done job holds the path and size of the file. A failed job names its code in error. An unknown id fails with not_found.",
    inputSchema: {
      type: "object",
      properties: { job: { type: "string", description: "The job id that backup_profile or export_profile returned." } },
      required: ["job"],
      additionalProperties: false,
    },
  },
  {
    name: "export_profile",
    description:
      "Start an export of the profile to one encrypted .adprofile file in the export folder of the core, as Export in the profile menu does. Another install imports the file with the passphrase. " +
      "Returns { job } with kind export and state running at once: read it with backup_job until state is done or failed. A done job holds the path and size of the file. " +
      "Fails with passphrase_too_short (fewer than 12 characters), profile_busy (another export, backup or restore holds the profile), profile_ephemeral, invalid_argument and agents_not_allowed.",
    inputSchema: {
      type: "object",
      properties: {
        ...backupProfileProperty,
        passphrase: {
          type: "string",
          description: "The passphrase that encrypts the file, 12 characters or more. The core stores and logs none of it. The importer needs it.",
        },
        includeSecrets: {
          type: "boolean",
          description: "true (default) puts the proxy password and the named secrets that the proxy reads into the file. false leaves them out.",
        },
      },
      required: ["passphrase"],
      additionalProperties: false,
    },
  },
  {
    name: "import_profile",
    description:
      "Import one .adprofile file from a path on the core machine, as Import profiles in the app does. It takes no profile: it works with no profile launched. " +
      "With preview true, it reads the file, writes nothing and returns the preview: profileId, profileName, device, proxy, cookieCount, clash (state free or taken, existingName, running), shortfalls and engine. " +
      "Without preview, it restores the profile and returns the report: the preview fields, restoredId, restoredName, onClash, cookiesQueued, secretsWritten, secretsKept and profile. " +
      "When a profile with the archived id exists, onClash replace overwrites it and copy imports a new profile. " +
      "Fails with invalid_paths (not an absolute path), not_a_file, invalid_argument (both or neither of passphrase and recoveryKey, or a wrong onClash), profile_exists (the id exists and onClash is absent), " +
      "agents_not_allowed (replace over a profile that does not allow agents), wrong_passphrase, not_a_profile_file, archive_damaged, engine_too_old and disk_full.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "The absolute path of the .adprofile file on the core machine." },
        passphrase: { type: "string", description: "The passphrase of the export. Send this or recoveryKey, not both." },
        recoveryKey: { type: "string", description: "The backup recovery key of another install, for one of its backup files. Send this or passphrase, not both." },
        preview: { type: "boolean", description: "true reads the file and returns the preview with no change. Default false." },
        onClash: {
          type: "string",
          enum: ["replace", "copy"],
          description: "What to do when a profile with the archived id exists: replace overwrites it, copy imports a new profile next to it. Run a preview to learn the clash.",
        },
      },
      required: ["path"],
      additionalProperties: false,
    },
  },
];
