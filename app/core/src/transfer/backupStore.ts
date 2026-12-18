// The profile_backups rows of profile-backup-transfer spec 2.14. A row keeps the
// manifest, so the list and the preview read no file. Rows of a deleted
// profile stay (Q5). The live column marks a copy of a running profile
// (live-backup spec D7); a row from before it reads 0.

import type { Db } from "@antidetect/profiles";
import type { ArchiveManifest } from "./archiveManifest.ts";
import { ensureColumn } from "./tableColumn.ts";
import type { BackupKind, ProfileBackupRecord } from "./transferTypes.ts";

interface BackupRow {
  id: string;
  profile_id: string;
  profile_name: string;
  path: string;
  size: number;
  kind: BackupKind;
  key_id: string;
  created_at: string;
  manifest_json: string;
  live: number;
}

const COLUMNS = "id, profile_id, profile_name, path, size, kind, key_id, created_at, manifest_json, live";
// Newest first; the id breaks a tie of two backups in one millisecond.
const NEWEST_FIRST = "ORDER BY created_at DESC, id DESC";

function toRecord(row: BackupRow): ProfileBackupRecord {
  return {
    id: row.id,
    profileId: row.profile_id,
    profileName: row.profile_name,
    path: row.path,
    size: row.size,
    kind: row.kind,
    live: row.live === 1,
    keyId: row.key_id,
    createdAt: row.created_at,
    manifest: JSON.parse(row.manifest_json) as ArchiveManifest,
  };
}

export class BackupStore {
  constructor(private readonly db: Db) {
    ensureColumn(db, "profile_backups", "live", "INTEGER NOT NULL DEFAULT 0");
  }

  insert(record: ProfileBackupRecord): void {
    this.db
      .prepare(`INSERT INTO profile_backups (${COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(
        record.id,
        record.profileId,
        record.profileName,
        record.path,
        record.size,
        record.kind,
        record.keyId,
        record.createdAt,
        JSON.stringify(record.manifest),
        record.live ? 1 : 0,
      );
  }

  list(profileId?: string): ProfileBackupRecord[] {
    const rows =
      profileId === undefined
        ? (this.db.prepare(`SELECT ${COLUMNS} FROM profile_backups ${NEWEST_FIRST}`).all() as BackupRow[])
        : (this.db.prepare(`SELECT ${COLUMNS} FROM profile_backups WHERE profile_id = ? ${NEWEST_FIRST}`).all(profileId) as BackupRow[]);
    return rows.map(toRecord);
  }

  get(id: string): ProfileBackupRecord | null {
    const row = this.db.prepare(`SELECT ${COLUMNS} FROM profile_backups WHERE id = ?`).get(id) as BackupRow | undefined;
    return row ? toRecord(row) : null;
  }

  // The created_at of the newest backup of a profile, or null.
  newestAt(profileId: string): string | null {
    const row = this.db
      .prepare(`SELECT created_at FROM profile_backups WHERE profile_id = ? ${NEWEST_FIRST} LIMIT 1`)
      .get(profileId) as { created_at: string } | undefined;
    return row?.created_at ?? null;
  }

  // The backups of a profile past the newest keep, oldest last.
  pastKeep(profileId: string, keep: number): ProfileBackupRecord[] {
    return this.list(profileId).slice(keep);
  }

  remove(id: string): void {
    this.db.prepare("DELETE FROM profile_backups WHERE id = ?").run(id);
  }
}
