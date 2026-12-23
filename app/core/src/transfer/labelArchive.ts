// The tags and the status of the user in an archive. They travel by name, and a
// restore finds each one by name or creates it. A seeded status keeps its id,
// which is the same on every install.

import { randomUUID } from "node:crypto";
import { MAX_STATUSES, MAX_TAGS_PER_PROFILE, SEEDED_STATUSES, type BrowserProfile, type Db } from "@antidetect/profiles";
import type { ArchivedLabel, ArchiveManifest } from "./archiveManifest.ts";

const SEEDED_IDS = new Set<string>(SEEDED_STATUSES.map((status) => status.id));
// The status of an import whose status this install cannot match.
const FALLBACK_STATUS = "new";

export function archivedTags(profile: Pick<BrowserProfile, "tags">): ArchivedLabel[] {
  return (profile.tags ?? []).map(({ name, color }) => ({ name, color }));
}

export function archivedStatus(db: Db, statusId: string): ArchivedLabel | undefined {
  if (SEEDED_IDS.has(statusId)) return undefined;
  const row = db.prepare("SELECT name, color FROM profile_statuses WHERE id = ?").get(statusId) as ArchivedLabel | undefined;
  return row ? { name: row.name, color: row.color } : undefined;
}

export interface RestoredStatus {
  id: string;
  // The id of the status this restore created, or null.
  created: string | null;
}

// An id this install holds stays: a seeded status, or a restore on the same install.
export function restoreStatus(db: Db, manifest: ArchiveManifest): RestoredStatus {
  const archivedId = manifest.profile.status;
  if (db.prepare("SELECT 1 FROM profile_statuses WHERE id = ?").get(archivedId)) return { id: archivedId, created: null };
  const label = manifest.statusLabel;
  if (!label) return { id: FALLBACK_STATUS, created: null };
  const found = db.prepare("SELECT id FROM profile_statuses WHERE name = ? COLLATE NOCASE").get(label.name) as { id: string } | undefined;
  if (found) return { id: found.id, created: null };
  const { count, next } = db
    .prepare("SELECT COUNT(*) AS count, coalesce(MAX(position) + 1, 0) AS next FROM profile_statuses")
    .get() as { count: number; next: number };
  if (count >= MAX_STATUSES) return { id: FALLBACK_STATUS, created: null };
  const id = randomUUID();
  db.prepare("INSERT INTO profile_statuses (id, name, color, position, created_at) VALUES (?, ?, ?, ?, ?)").run(
    id,
    label.name,
    label.color,
    next,
    new Date().toISOString(),
  );
  return { id, created: id };
}

// Links the archived tags to the profile in archived order, up to the per-profile
// cap. Returns the ids of the tags this restore created.
export function restoreTags(db: Db, manifest: ArchiveManifest, profileId: string): string[] {
  const labels = (manifest.tags ?? archivedTags(manifest.profile)).slice(0, MAX_TAGS_PER_PROFILE);
  const find = db.prepare("SELECT id FROM tags WHERE name = ? COLLATE NOCASE");
  const insertTag = db.prepare("INSERT INTO tags (id, name, color, created_at) VALUES (?, ?, ?, ?)");
  const link = db.prepare("INSERT OR IGNORE INTO profile_tags (profile_id, tag_id) VALUES (?, ?)");
  const created: string[] = [];
  for (const label of labels) {
    let id = (find.get(label.name) as { id: string } | undefined)?.id;
    if (id === undefined) {
      id = randomUUID();
      insertTag.run(id, label.name, label.color, new Date().toISOString());
      created.push(id);
    }
    link.run(profileId, id);
  }
  return created;
}

// The undo of a failed restore. A created tag or status that another profile
// took since stays.
export function removeCreatedLabels(db: Db, tagIds: readonly string[], statusId: string | null): void {
  for (const id of tagIds) {
    if (!db.prepare("SELECT 1 FROM profile_tags WHERE tag_id = ?").get(id)) db.prepare("DELETE FROM tags WHERE id = ?").run(id);
  }
  if (statusId !== null && !db.prepare("SELECT 1 FROM profiles WHERE status_id = ?").get(statusId)) {
    db.prepare("DELETE FROM profile_statuses WHERE id = ?").run(statusId);
  }
}
