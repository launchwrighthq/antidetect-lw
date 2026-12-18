// Synchronous reads of the live profiles for the MCP profile resolver: names
// (agent-control spec 2.10), and the status and tags of each profile with the
// tag and status lookups of list_profiles (profile-organisation spec 2.11). A
// trashed profile is left out, so its name causes no ambiguity.

import type { Db } from "@antidetect/profiles";

export interface ProfileName {
  id: string;
  name: string;
}

export interface ProfileLabels {
  // The status name; the raw status id when no status row holds it.
  status: string;
  // Tag names in name order.
  tags: string[];
}

export interface ProfileDirectory {
  names(): ProfileName[];
  labels(profileIds: readonly string[]): Map<string, ProfileLabels>;
  // The id of the tag or status with this id, else with this exact name.
  tagId(ref: string): string | undefined;
  statusId(ref: string): string | undefined;
}

interface IdRow {
  id: string;
}

export function profileNameReader(db: Db): ProfileDirectory {
  const names = db.prepare("SELECT id, name FROM profiles WHERE deleted_at IS NULL");
  const statuses = db.prepare(
    `SELECT p.id AS id, COALESCE(s.name, p.status_id, '') AS status
     FROM profiles p LEFT JOIN profile_statuses s ON s.id = p.status_id
     WHERE p.id IN (SELECT value FROM json_each(?))`,
  );
  const tags = db.prepare(
    `SELECT pt.profile_id AS id, t.name AS name
     FROM profile_tags pt JOIN tags t ON t.id = pt.tag_id
     WHERE pt.profile_id IN (SELECT value FROM json_each(?))
     ORDER BY t.name COLLATE NOCASE, t.name`,
  );
  const tagById = db.prepare("SELECT id FROM tags WHERE id = ?");
  const tagByName = db.prepare("SELECT id FROM tags WHERE name = ?");
  const statusById = db.prepare("SELECT id FROM profile_statuses WHERE id = ?");
  const statusByName = db.prepare("SELECT id FROM profile_statuses WHERE name = ?");

  return {
    names: () => names.all() as ProfileName[],
    labels(profileIds) {
      const ids = JSON.stringify(profileIds);
      const result = new Map<string, ProfileLabels>();
      for (const row of statuses.all(ids) as { id: string; status: string }[]) {
        result.set(row.id, { status: row.status, tags: [] });
      }
      for (const row of tags.all(ids) as { id: string; name: string }[]) result.get(row.id)?.tags.push(row.name);
      return result;
    },
    tagId: (ref) => ((tagById.get(ref) ?? tagByName.get(ref)) as IdRow | undefined)?.id,
    statusId: (ref) => ((statusById.get(ref) ?? statusByName.get(ref)) as IdRow | undefined)?.id,
  };
}
