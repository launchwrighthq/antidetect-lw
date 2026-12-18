// Status labels (organisation spec 2.4, D3). The list lives in profile_statuses
// and profiles.status_id points into it. addMissingColumns copies no REFERENCES
// clause, so this file enforces the link: an unknown id is refused, and a delete
// moves every holder, trashed profiles too, to a replacement in one transaction.

import { newId } from "./ids.ts";
import {
  InvalidStatusError,
  LastStatusError,
  OrderMismatchError,
  StatusExistsError,
  StatusInUseError,
  StatusNotFoundError,
  UnknownStatusError,
} from "./errors.ts";
import type { CreateStatusInput, StatusRecord, UpdateStatusInput } from "./index.ts";
import type { Db } from "./db.ts";

export const MAX_STATUSES = 30;
const MAX_STATUS_NAME = 24;
const COLOR_PATTERN = /^#[0-9A-Fa-f]{6}$/;

const STATUS_RECORD_SQL = `SELECT s.id, s.name, s.color, s.position, COUNT(p.id) AS count
  FROM profile_statuses s
  LEFT JOIN profiles p ON p.status_id = s.id AND p.deleted_at IS NULL`;

export function listStatuses(db: Db): StatusRecord[] {
  return db.prepare(`${STATUS_RECORD_SQL} GROUP BY s.id ORDER BY s.position, s.name`).all() as StatusRecord[];
}

function readStatus(db: Db, id: string): StatusRecord {
  const row = db.prepare(`${STATUS_RECORD_SQL} WHERE s.id = ? GROUP BY s.id`).get(id) as StatusRecord | undefined;
  if (!row) throw new StatusNotFoundError(id);
  return row;
}

// The status of a new profile and of a clone.
export function firstStatusId(db: Db): string {
  const row = db.prepare("SELECT id FROM profile_statuses ORDER BY position, name LIMIT 1").get() as
    { id: string } | undefined;
  if (!row) throw new Error("profile_statuses is empty; openDatabase seeds it, so the database was changed by hand");
  return row.id;
}

export function requireStatusId(db: Db, id: string): string {
  if (!db.prepare("SELECT 1 FROM profile_statuses WHERE id = ?").get(id)) throw new UnknownStatusError(id);
  return id;
}

function checkName(raw: string): string {
  const name = raw.trim();
  if (name.length < 1 || name.length > MAX_STATUS_NAME) {
    throw new InvalidStatusError(`a status name has 1 to ${MAX_STATUS_NAME} characters, got ${JSON.stringify(raw)}`);
  }
  return name;
}

function checkColor(color: string): string {
  if (!COLOR_PATTERN.test(color))
    throw new InvalidStatusError(`a status color is #RRGGBB, got ${JSON.stringify(color)}`);
  return color;
}

function refuseTakenName(db: Db, name: string, exceptId: string | null): void {
  const taken = db
    .prepare("SELECT 1 FROM profile_statuses WHERE name = ? COLLATE NOCASE AND id IS NOT ?")
    .get(name, exceptId);
  if (taken) throw new StatusExistsError(name);
}

function translateUnique(error: unknown, name: string): unknown {
  const code = (error as { code?: unknown }).code;
  return code === "SQLITE_CONSTRAINT_UNIQUE" ? new StatusExistsError(name) : error;
}

export function createStatus(db: Db, input: CreateStatusInput): StatusRecord {
  const name = checkName(input.name);
  const color = checkColor(input.color);
  const id = newId();
  db.transaction(() => {
    refuseTakenName(db, name, null);
    const { count, next } = db
      .prepare("SELECT COUNT(*) AS count, coalesce(MAX(position) + 1, 0) AS next FROM profile_statuses")
      .get() as { count: number; next: number };
    if (count >= MAX_STATUSES) throw new InvalidStatusError(`the status list holds at most ${MAX_STATUSES} statuses`);
    try {
      db.prepare("INSERT INTO profile_statuses (id, name, color, position, created_at) VALUES (?, ?, ?, ?, ?)").run(
        id,
        name,
        color,
        next,
        new Date().toISOString(),
      );
    } catch (error) {
      throw translateUnique(error, name);
    }
  })();
  return readStatus(db, id);
}

export function updateStatus(db: Db, id: string, patch: UpdateStatusInput): StatusRecord {
  readStatus(db, id);
  const name = patch.name === undefined ? null : checkName(patch.name);
  const color = patch.color === undefined ? null : checkColor(patch.color);
  if (name !== null) refuseTakenName(db, name, id);
  try {
    db.prepare("UPDATE profile_statuses SET name = coalesce(?, name), color = coalesce(?, color) WHERE id = ?").run(
      name,
      color,
      id,
    );
  } catch (error) {
    throw translateUnique(error, name ?? id);
  }
  return readStatus(db, id);
}

function renumber(db: Db, ids: string[]): void {
  const move = db.prepare("UPDATE profile_statuses SET position = ? WHERE id = ?");
  ids.forEach((id, position) => move.run(position, id));
}

export function reorderStatuses(db: Db, ids: string[]): StatusRecord[] {
  db.transaction(() => {
    const current = listStatuses(db).map((status) => status.id);
    const asked = new Set(ids);
    if (asked.size !== ids.length || ids.length !== current.length || current.some((id) => !asked.has(id))) {
      throw new OrderMismatchError();
    }
    renumber(db, ids);
  })();
  return listStatuses(db);
}

export function removeStatus(db: Db, id: string, replaceWith?: string): void {
  db.transaction(() => {
    const ordered = listStatuses(db).map((status) => status.id);
    if (!ordered.includes(id)) throw new StatusNotFoundError(id);
    if (ordered.length === 1) throw new LastStatusError(id);
    if (replaceWith !== undefined && (replaceWith === id || !ordered.includes(replaceWith))) {
      throw new UnknownStatusError(replaceWith);
    }
    const { count } = db.prepare("SELECT COUNT(*) AS count FROM profiles WHERE status_id = ?").get(id) as {
      count: number;
    };
    if (count > 0 && replaceWith === undefined) throw new StatusInUseError(id, count);
    if (replaceWith !== undefined) {
      db.prepare("UPDATE profiles SET status_id = ? WHERE status_id = ?").run(replaceWith, id);
    }
    db.prepare("DELETE FROM profile_statuses WHERE id = ?").run(id);
    renumber(
      db,
      ordered.filter((statusId) => statusId !== id),
    );
  })();
}
