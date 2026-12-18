// Writes to the append-only activity log (spec 2.11, D14). Nothing here
// updates or deletes a row; only the log retention job deletes.
import { randomUUID } from "node:crypto";
import type { ActivityAction, ActivityVia, TeamEventIn } from "@antidetect/contracts";
import type { Queryable } from "../db/pool.ts";

// An event that the server records on its own, such as a sign-in.
export interface ServerEvent {
  action: ActivityAction;
  actorUserId: string;
  machineId: string | null;
  actorTokenId?: string | null;
  profileId?: string | null;
  groupId?: string | null;
  nameCt?: string | null;
  detail?: Record<string, unknown>;
}

// The acting session of a batch that a core sends.
export interface EventSource {
  actorUserId: string;
  machineId: string | null;
}

interface EventRow {
  id: string;
  at: Date | string;
  receivedAt: Date;
  actorUserId: string;
  actorTokenId: string | null;
  via: ActivityVia;
  machineId: string | null;
  action: ActivityAction;
  profileId: string | null;
  groupId: string | null;
  nameCt: string | null;
  detail: Record<string, unknown>;
}

const COLUMNS = 12;

// Answers the number of rows inserted; a known id is skipped (an idempotent resend).
async function insertRows(q: Queryable, rows: EventRow[]): Promise<number> {
  if (rows.length === 0) return 0;
  const params: unknown[] = [];
  const tuples = rows.map((row, index) => {
    params.push(
      row.id,
      row.at,
      row.receivedAt,
      row.actorUserId,
      row.actorTokenId,
      row.via,
      row.machineId,
      row.action,
      row.profileId,
      row.groupId,
      row.nameCt,
      JSON.stringify(row.detail),
    );
    const base = index * COLUMNS;
    return `(${Array.from({ length: COLUMNS }, (_, column) => `$${base + column + 1}`).join(", ")})`;
  });
  const inserted = await q.query<{ id: string }>(
    `INSERT INTO activity_events (id, at, received_at, actor_user_id, actor_token_id, via, machine_id, action,
       profile_id, group_id, name_ct, detail)
     VALUES ${tuples.join(", ")}
     ON CONFLICT (id) DO NOTHING
     RETURNING id`,
    params,
  );
  return inserted.length;
}

export function insertServerEvents(q: Queryable, events: ServerEvent[], now: Date = new Date()): Promise<number> {
  return insertRows(
    q,
    events.map((event) => ({
      id: randomUUID(),
      at: now,
      receivedAt: now,
      actorUserId: event.actorUserId,
      actorTokenId: event.actorTokenId ?? null,
      via: "server",
      machineId: event.machineId,
      action: event.action,
      profileId: event.profileId ?? null,
      groupId: event.groupId ?? null,
      nameCt: event.nameCt ?? null,
      detail: event.detail ?? {},
    })),
  );
}

// Events from a core keep their own id and time; the actor and the machine
// come from the session that sent them, never from the body.
export function insertCoreEvents(q: Queryable, source: EventSource, events: TeamEventIn[], now: Date): Promise<number> {
  return insertRows(
    q,
    events.map((event) => ({
      id: event.id,
      at: event.at,
      receivedAt: now,
      actorUserId: source.actorUserId,
      actorTokenId: event.actorTokenId,
      via: event.via,
      machineId: source.machineId,
      action: event.action,
      profileId: event.profileId,
      groupId: event.groupId,
      nameCt: event.nameCt,
      detail: event.detail,
    })),
  );
}
