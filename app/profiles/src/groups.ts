// Profile groups (spec section 2.4). A group names a set of profiles. A profile
// references its group by group_id. Removing a group sets group_id to NULL on
// its profiles through the ON DELETE SET NULL foreign key, so no profile is lost.

import { newId } from "./ids.ts";
import { GroupNameTakenError, GroupNotFoundError, InvalidGroupNameError } from "./errors.ts";
import type { CreateGroupInput, ProfileGroup } from "./index.ts";
import type { Db } from "./db.ts";

interface GroupRow {
  id: string;
  name: string;
  color: string | null;
  is_default: number;
  created_at: string;
}

function rowToGroup(row: GroupRow): ProfileGroup {
  const group: ProfileGroup = {
    id: row.id,
    name: row.name,
    isDefault: row.is_default === 1,
    createdAt: row.created_at,
  };
  if (row.color !== null) group.color = row.color;
  return group;
}

function getGroup(db: Db, id: string): ProfileGroup {
  const row = db.prepare("SELECT id, name, color, is_default, created_at FROM groups WHERE id = ?").get(id) as
    | GroupRow
    | undefined;
  if (row === undefined) throw new GroupNotFoundError(id);
  return rowToGroup(row);
}

export function createGroup(db: Db, input: CreateGroupInput): ProfileGroup {
  const id = newId();
  const createdAt = new Date().toISOString();
  db.prepare("INSERT INTO groups (id, name, color, created_at) VALUES (@id, @name, @color, @created_at)").run({
    id,
    name: input.name,
    color: input.color ?? null,
    created_at: createdAt,
  });
  return {
    id,
    name: input.name,
    ...(input.color !== undefined ? { color: input.color } : {}),
    isDefault: false,
    createdAt,
  };
}

export function listGroups(db: Db): ProfileGroup[] {
  const rows = db
    .prepare("SELECT id, name, color, is_default, created_at FROM groups ORDER BY name ASC")
    .all() as GroupRow[];
  return rows.map(rowToGroup);
}

// The id of the default group, or null when none is set.
export function defaultGroupId(db: Db): string | null {
  const row = db.prepare("SELECT id FROM groups WHERE is_default = 1").get() as { id: string } | undefined;
  return row?.id ?? null;
}

// Marks the group as the default, or clears it. Marking one clears the previous
// default first, in one transaction, so one group is the default at most (D2).
export function setGroupDefault(db: Db, id: string, isDefault: boolean): ProfileGroup {
  if (isDefault) {
    db.transaction(() => {
      db.prepare("UPDATE groups SET is_default = 0 WHERE is_default = 1").run();
      const result = db.prepare("UPDATE groups SET is_default = 1 WHERE id = ?").run(id);
      if (result.changes === 0) throw new GroupNotFoundError(id);
    })();
  } else {
    const result = db.prepare("UPDATE groups SET is_default = 0 WHERE id = ?").run(id);
    if (result.changes === 0) throw new GroupNotFoundError(id);
  }
  return getGroup(db, id);
}

export const MAX_GROUP_NAME = 64;

function checkGroupName(raw: string): string {
  const name = raw.trim();
  if (name.length === 0) throw new InvalidGroupNameError("a group name is required", "group_name_required");
  if (name.length > MAX_GROUP_NAME) {
    throw new InvalidGroupNameError(
      `a group name has ${MAX_GROUP_NAME} characters at most, got ${name.length}`,
      "group_name_too_long",
    );
  }
  return name;
}

// The groups table has no unique index on name, and a create still accepts a
// duplicate (group-rename spec 1.5), so the rename compares in code.
function refuseTakenGroupName(db: Db, name: string, exceptId: string): void {
  const key = name.toLowerCase();
  const rows = db.prepare("SELECT name FROM groups WHERE id <> ?").all(exceptId) as { name: string }[];
  if (rows.some((row) => row.name.trim().toLowerCase() === key)) throw new GroupNameTakenError(name);
}

// Changes the name only, so the id, the default mark, the profiles and the
// extension rows of the group stay (group-rename spec 2.2).
export function renameGroup(db: Db, id: string, rawName: string): ProfileGroup {
  const name = checkGroupName(rawName);
  db.transaction(() => {
    getGroup(db, id);
    refuseTakenGroupName(db, name, id);
    db.prepare("UPDATE groups SET name = ? WHERE id = ?").run(name, id);
  })();
  return getGroup(db, id);
}

export function removeGroup(db: Db, id: string): void {
  const result = db.prepare("DELETE FROM groups WHERE id = ?").run(id);
  if (result.changes === 0) throw new GroupNotFoundError(id);
}
