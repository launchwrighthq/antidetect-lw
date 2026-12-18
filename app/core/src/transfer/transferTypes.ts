// The job, backup and settings shapes of profile-backup-transfer spec 2.13 and
// 2.14. The restore code, the HTTP routes and the UI types mirror them exactly.

import type { ArchiveManifest } from "./archiveManifest.ts";

export type TransferKind = "export" | "backup" | "restore";

export type TransferState = "running" | "done" | "failed" | "skipped";

export interface TransferJob {
  id: string;
  kind: TransferKind;
  profileId: string;
  state: TransferState;
  bytesDone: number;
  bytesTotal: number;
  path: string | null;
  // The size of the written file in bytes, once an export or a backup is done.
  size: number | null;
  error: string | null;
  startedAt: string;
  finishedAt: string | null;
}

export type BackupKind = "scheduled" | "manual" | "before-restore";

// The work that holds a profile: a delete, one of the transfer jobs (2.10), or
// the pack of a team upload (team-sharing spec 2.8).
export type HoldOperation = "delete" | TransferKind | "upload";

export interface ProfileBackupRecord {
  id: string;
  profileId: string;
  profileName: string;
  path: string;
  size: number;
  kind: BackupKind;
  // True for a copy of a running profile (live-backup spec D7).
  live: boolean;
  // The key id of the backup key, in hex (2.3).
  keyId: string;
  createdAt: string;
  manifest: ArchiveManifest;
}

export type BackupIntervalHours = 6 | 12 | 24 | 168;

export interface BackupSettings {
  backupsEnabled: boolean;
  backupIntervalHours: BackupIntervalHours;
  backupKeep: number;
  backupFolder: string;
  exportFolder: string;
}
