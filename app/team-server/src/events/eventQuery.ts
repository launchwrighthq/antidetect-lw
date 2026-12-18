// Reads the activity log with filters and a keyset cursor on (at, id),
// newest first (spec 2.11). groups limits a member or viewer to the events of
// their granted groups; an event with no group is for owner and admin only.
import type { ActivityAction, ActivityVia, ListEventsQuery, ListEventsResponse, TeamEventOut } from "@antidetect/contracts";
import type { Queryable } from "../db/pool.ts";

export const EVENT_PAGE_SIZE = 100;

interface EventOutRow {
  id: string;
  at: Date;
  at_key: string;
  received_at: Date;
  actor_user_id: string;
  actor_email: string | null;
  actor_token_id: string | null;
  via: ActivityVia;
  machine_id: string | null;
  machine_name: string | null;
  action: ActivityAction;
  profile_id: string | null;
  group_id: string | null;
  name_ct: string | null;
  detail: Record<string, unknown>;
}

// PostgreSQL timestamptz text, kept to the microsecond so the keyset never skips a row.
const TIMESTAMP_TEXT = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}(:?\d{2})?)?$/;
const UUID_TEXT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface EventCursor {
  at: string;
  id: string;
}

export function encodeCursor(cursor: EventCursor): string {
  return Buffer.from(JSON.stringify(cursor), "utf8").toString("base64url");
}

export function decodeCursor(text: string): EventCursor | null {
  try {
    const value = JSON.parse(Buffer.from(text, "base64url").toString("utf8")) as Partial<EventCursor>;
    if (typeof value.at !== "string" || typeof value.id !== "string") return null;
    if (!TIMESTAMP_TEXT.test(value.at) || !UUID_TEXT.test(value.id)) return null;
    return { at: value.at, id: value.id };
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}

function toOut(row: EventOutRow): TeamEventOut {
  return {
    id: row.id,
    at: row.at.toISOString(),
    receivedAt: row.received_at.toISOString(),
    actorUserId: row.actor_user_id,
    actorEmail: row.actor_email ?? "",
    actorTokenId: row.actor_token_id,
    via: row.via,
    machineId: row.machine_id,
    machineName: row.machine_name,
    action: row.action,
    profileId: row.profile_id,
    groupId: row.group_id,
    nameCt: row.name_ct,
    detail: row.detail,
  };
}

export interface EventFilter extends Omit<ListEventsQuery, "cursor"> {
  cursor: EventCursor | null;
  groups: "all" | string[];
  limit?: number;
}

export async function listEvents(q: Queryable, filter: EventFilter): Promise<ListEventsResponse> {
  const where: string[] = [];
  const params: unknown[] = [];
  const add = (clause: (placeholder: string) => string, value: unknown) => {
    params.push(value);
    where.push(clause(`$${params.length}`));
  };
  if (filter.groups !== "all") add((p) => `e.group_id = ANY(${p}::text[])`, filter.groups);
  if (filter.profile) add((p) => `e.profile_id = ${p}`, filter.profile);
  if (filter.user) add((p) => `e.actor_user_id::text = ${p}`, filter.user);
  if (filter.machine) add((p) => `e.machine_id::text = ${p}`, filter.machine);
  if (filter.action) add((p) => `e.action = ${p}`, filter.action);
  if (filter.from) add((p) => `e.at >= ${p}::timestamptz`, filter.from);
  if (filter.to) add((p) => `e.at <= ${p}::timestamptz`, filter.to);
  if (filter.cursor) {
    params.push(filter.cursor.at, filter.cursor.id);
    where.push(`(e.at, e.id) < ($${params.length - 1}::timestamptz, $${params.length}::uuid)`);
  }
  const limit = filter.limit ?? EVENT_PAGE_SIZE;
  params.push(limit + 1);
  const rows = await q.query<EventOutRow>(
    `SELECT e.id, e.at, e.at::text AS at_key, e.received_at, e.actor_user_id, u.email AS actor_email, e.actor_token_id, e.via,
            e.machine_id, m.name AS machine_name, e.action, e.profile_id, e.group_id, e.name_ct, e.detail
     FROM activity_events e
     LEFT JOIN users u ON u.id = e.actor_user_id
     LEFT JOIN machines m ON m.id = e.machine_id
     ${where.length > 0 ? `WHERE ${where.join(" AND ")}` : ""}
     ORDER BY e.at DESC, e.id DESC
     LIMIT $${params.length}`,
    params,
  );
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  const cursor = rows.length > limit && last ? encodeCursor({ at: last.at_key, id: last.id }) : null;
  return { events: page.map(toOut), cursor };
}
