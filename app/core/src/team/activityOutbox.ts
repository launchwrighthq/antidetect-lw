// The local outbox of activity events (team-sharing spec 2.11, D14), the
// activity_outbox table of contracts/db/app-schema.sql. insert is synchronous,
// so a caller runs it inside the db.transaction of the change it records.

import type { TeamEventIn } from "@antidetect/contracts";
import type { Db } from "@antidetect/profiles";

// The stored event. nameCt stays null here: the core encrypts profileName with
// the group key at send time. actorUserId and machineId record who acted on
// which machine, so a later sign-in of another user does not take the event.
// actorUserId is null before any sign-in, as on auth.sign_in_failed.
export interface OutboxEvent extends TeamEventIn {
  actorUserId: string | null;
  machineId: string | null;
  profileName: string | null;
}

// Keyset position in the unsent rows, ordered by at, then id.
export interface OutboxCursor {
  at: string;
  id: string;
}

export interface PendingQuery {
  // Events of this user and events with no user.
  actorUserId?: string;
  after?: OutboxCursor;
}

interface Row {
  event_json: string;
}

export class ActivityOutbox {
  constructor(private readonly db: Db) {}

  // A second insert of one id is a no-op, so a retried record keeps one row.
  insert(event: OutboxEvent): void {
    this.db
      .prepare("INSERT INTO activity_outbox (id, at, event_json, sent_at) VALUES (?, ?, ?, NULL) ON CONFLICT(id) DO NOTHING")
      .run(event.id, event.at, JSON.stringify(event));
  }

  // The oldest unsent events, at most limit of them.
  pending(limit: number, query: PendingQuery = {}): OutboxEvent[] {
    const where = ["sent_at IS NULL"];
    const args: (string | number)[] = [];
    if (query.actorUserId !== undefined) {
      where.push("coalesce(json_extract(event_json, '$.actorUserId'), ?) = ?");
      args.push(query.actorUserId, query.actorUserId);
    }
    if (query.after !== undefined) {
      where.push("(at > ? OR (at = ? AND id > ?))");
      args.push(query.after.at, query.after.at, query.after.id);
    }
    const rows = this.db
      .prepare(`SELECT event_json FROM activity_outbox WHERE ${where.join(" AND ")} ORDER BY at, id LIMIT ?`)
      .all(...args, limit) as Row[];
    return rows.map((row) => JSON.parse(row.event_json) as OutboxEvent);
  }

  markSent(ids: readonly string[], sentAt: string): void {
    const mark = this.db.prepare("UPDATE activity_outbox SET sent_at = ? WHERE id = ? AND sent_at IS NULL");
    this.db.transaction(() => {
      for (const id of ids) mark.run(sentAt, id);
    })();
  }
}
