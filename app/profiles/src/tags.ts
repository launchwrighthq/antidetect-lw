// Tags (organisation spec 2.3, D2). A tag is one row of the tags table, so a
// rename changes one row and shows on every tagged profile. profile_tags links
// a profile to 0 to 100 tags. A tag delete cascades out of profile_tags and
// changes no other profile column, for live and trashed profiles alike.

import { PROFILE_PALETTE } from "@antidetect/contracts";
import { newId } from "./ids.ts";
import {
  InvalidTagError,
  ProfileNotFoundError,
  TagExistsError,
  TagNotFoundError,
  TooManyTagsError,
  UnknownTagError,
} from "./errors.ts";
import type { CreateTagInput, ProfileTag, TagAssignMode, TagRecord, UpdateTagInput } from "./index.ts";
import type { Db } from "./db.ts";

export const MAX_TAGS_PER_PROFILE = 100;
const MAX_TAG_NAME = 32;
const COLOR_PATTERN = /^#[0-9A-Fa-f]{6}$/;

const TAG_RECORD_SQL = `SELECT t.id, t.name, t.color, COUNT(p.id) AS count
  FROM tags t
  LEFT JOIN profile_tags pt ON pt.tag_id = t.id
  LEFT JOIN profiles p ON p.id = pt.profile_id AND p.deleted_at IS NULL`;

export function listTags(db: Db): TagRecord[] {
  return db.prepare(`${TAG_RECORD_SQL} GROUP BY t.id ORDER BY t.name COLLATE NOCASE, t.name`).all() as TagRecord[];
}

function readTag(db: Db, id: string): TagRecord {
  const row = db.prepare(`${TAG_RECORD_SQL} WHERE t.id = ? GROUP BY t.id`).get(id) as TagRecord | undefined;
  if (!row) throw new TagNotFoundError(id);
  return row;
}

function checkName(raw: string): string {
  const name = raw.trim();
  if (name.length < 1 || name.length > MAX_TAG_NAME) {
    throw new InvalidTagError(`a tag name has 1 to ${MAX_TAG_NAME} characters, got ${JSON.stringify(raw)}`);
  }
  return name;
}

function checkColor(color: string): string {
  if (!COLOR_PATTERN.test(color)) throw new InvalidTagError(`a tag color is #RRGGBB, got ${JSON.stringify(color)}`);
  return color;
}

function refuseTakenName(db: Db, name: string, exceptId: string | null): void {
  const taken = db.prepare("SELECT 1 FROM tags WHERE name = ? COLLATE NOCASE AND id IS NOT ?").get(name, exceptId);
  if (taken) throw new TagExistsError(name);
}

// The unique index refuses a name that another replica took between the check
// and the write.
function translateUnique(error: unknown, name: string): unknown {
  const code = (error as { code?: unknown }).code;
  return code === "SQLITE_CONSTRAINT_UNIQUE" ? new TagExistsError(name) : error;
}

export function createTag(db: Db, input: CreateTagInput): TagRecord {
  const name = checkName(input.name);
  refuseTakenName(db, name, null);
  const { count } = db.prepare("SELECT COUNT(*) AS count FROM tags").get() as { count: number };
  const color = input.color === undefined ? PROFILE_PALETTE[count % PROFILE_PALETTE.length]! : checkColor(input.color);
  const id = newId();
  try {
    db.prepare("INSERT INTO tags (id, name, color, created_at) VALUES (?, ?, ?, ?)").run(
      id,
      name,
      color,
      new Date().toISOString(),
    );
  } catch (error) {
    throw translateUnique(error, name);
  }
  return readTag(db, id);
}

export function updateTag(db: Db, id: string, patch: UpdateTagInput): TagRecord {
  readTag(db, id);
  const name = patch.name === undefined ? undefined : checkName(patch.name);
  const color = patch.color === undefined ? undefined : checkColor(patch.color);
  if (name !== undefined) refuseTakenName(db, name, id);
  try {
    db.prepare("UPDATE tags SET name = coalesce(?, name), color = coalesce(?, color) WHERE id = ?").run(
      name ?? null,
      color ?? null,
      id,
    );
  } catch (error) {
    throw translateUnique(error, name ?? "");
  }
  return readTag(db, id);
}

export function removeTag(db: Db, id: string): void {
  const result = db.prepare("DELETE FROM tags WHERE id = ?").run(id);
  if (result.changes === 0) throw new TagNotFoundError(id);
}

// The tags of one profile, or of every profile when profileId is absent, by name.
export function tagsByProfile(db: Db, profileId?: string): Map<string, ProfileTag[]> {
  const where = profileId === undefined ? "" : "WHERE pt.profile_id = ?";
  const rows = db
    .prepare(
      `SELECT pt.profile_id, t.id, t.name, t.color FROM profile_tags pt JOIN tags t ON t.id = pt.tag_id
       ${where} ORDER BY t.name COLLATE NOCASE, t.name`,
    )
    .all(...(profileId === undefined ? [] : [profileId])) as Array<ProfileTag & { profile_id: string }>;
  const map = new Map<string, ProfileTag[]>();
  for (const { profile_id: owner, id, name, color } of rows) {
    const list = map.get(owner) ?? [];
    list.push({ id, name, color });
    map.set(owner, list);
  }
  return map;
}

// Dedupes the ids and refuses an unknown id or more than 20. Call it before
// any write, so a refused set changes nothing.
export function checkTagIds(db: Db, profileId: string, tagIds: string[]): string[] {
  const unique = [...new Set(tagIds)];
  if (unique.length > MAX_TAGS_PER_PROFILE) throw new TooManyTagsError(profileId, MAX_TAGS_PER_PROFILE);
  const exists = db.prepare("SELECT 1 FROM tags WHERE id = ?");
  const unknown = unique.filter((id) => !exists.get(id));
  if (unknown.length > 0) throw new UnknownTagError(unknown);
  return unique;
}

// Replaces the tag set of one profile. Run it inside the caller's transaction.
export function writeProfileTags(db: Db, profileId: string, tagIds: string[]): void {
  db.prepare("DELETE FROM profile_tags WHERE profile_id = ?").run(profileId);
  const insert = db.prepare("INSERT INTO profile_tags (profile_id, tag_id) VALUES (?, ?)");
  for (const tagId of tagIds) insert.run(profileId, tagId);
}

export function copyProfileTags(db: Db, sourceId: string, targetId: string): void {
  db.prepare(
    "INSERT INTO profile_tags (profile_id, tag_id) SELECT ?, tag_id FROM profile_tags WHERE profile_id = ?",
  ).run(targetId, sourceId);
}

export function assignTag(db: Db, tagId: string, profileIds: string[], mode: TagAssignMode): number {
  if (!db.prepare("SELECT 1 FROM tags WHERE id = ?").get(tagId)) throw new UnknownTagError([tagId]);
  const profileExists = db.prepare("SELECT 1 FROM profiles WHERE id = ?");
  const tagCount = db.prepare("SELECT COUNT(*) AS count FROM profile_tags WHERE profile_id = ?");
  const add = db.prepare("INSERT OR IGNORE INTO profile_tags (profile_id, tag_id) VALUES (?, ?)");
  const remove = db.prepare("DELETE FROM profile_tags WHERE profile_id = ? AND tag_id = ?");
  return db.transaction(() => {
    let changed = 0;
    for (const profileId of new Set(profileIds)) {
      if (!profileExists.get(profileId)) throw new ProfileNotFoundError(profileId);
      changed += (mode === "add" ? add : remove).run(profileId, tagId).changes;
      if (mode === "add" && (tagCount.get(profileId) as { count: number }).count > MAX_TAGS_PER_PROFILE) {
        throw new TooManyTagsError(profileId, MAX_TAGS_PER_PROFILE);
      }
    }
    return changed;
  })();
}
