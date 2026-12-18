// The warmup_events table, the per-profile log (spec 2.9, D16). A row keeps the
// host and the path of a URL, never its query or fragment, and never a cookie
// or form value: detail is the caller's short text, the term for a search.
// Only a stop row carries a screenshot, a PNG of the viewport.

import type { Db } from "@antidetect/profiles";
import type { WarmupEvent, WarmupEventKind, WarmupEventPage } from "@antidetect/contracts";

export const EVENT_PAGE_DEFAULT = 100;
export const EVENT_PAGE_MAX = 500;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export interface NewWarmupEvent {
  planId: string;
  sessionId: string;
  profileId: string;
  kind: WarmupEventKind;
  url?: string;
  detail?: string;
  screenshot?: Buffer;
  at: string;
}

export interface EventPageQuery {
  profileId?: string;
  after?: string | number;
  limit?: number;
}

interface EventRow {
  id: number;
  plan_id: string;
  session_id: string;
  profile_id: string;
  at: string;
  kind: WarmupEventKind;
  host: string | null;
  path: string | null;
  detail: string | null;
  has_screenshot: number;
}

const COLUMNS = "id, plan_id, session_id, profile_id, at, kind, host, path, detail, screenshot IS NOT NULL AS has_screenshot";

function toEvent(row: EventRow): WarmupEvent {
  return {
    id: String(row.id),
    planId: row.plan_id,
    sessionId: row.session_id,
    profileId: row.profile_id,
    at: row.at,
    kind: row.kind,
    host: row.host,
    path: row.path,
    detail: row.detail,
    hasScreenshot: row.has_screenshot === 1,
  };
}

function hostAndPath(url: string | undefined): { host: string | null; path: string | null } {
  if (url === undefined) return { host: null, path: null };
  const parsed = new URL(url);
  return { host: parsed.host === "" ? null : parsed.host, path: parsed.pathname === "" ? null : parsed.pathname };
}

function checkScreenshot(event: NewWarmupEvent): void {
  if (event.screenshot === undefined) return;
  if (event.kind !== "stop") throw new Error(`a warm-up ${event.kind} event cannot keep a screenshot; only a stop event does`);
  if (!event.screenshot.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) throw new Error("a warm-up stop screenshot must be a PNG");
}

function cursorId(after: string | number | undefined): number {
  if (after === undefined) return 0;
  const id = Number(after);
  if (!Number.isInteger(id) || id < 0) throw new RangeError(`after must be an event id, got ${String(after)}`);
  return id;
}

function pageLimit(limit: number | undefined): number {
  if (limit === undefined) return EVENT_PAGE_DEFAULT;
  if (!Number.isInteger(limit) || limit < 1) throw new RangeError(`limit must be a whole number of 1 or more, got ${limit}`);
  return Math.min(limit, EVENT_PAGE_MAX);
}

export class WarmupEventStore {
  constructor(private readonly db: Db) {}

  append(event: NewWarmupEvent): WarmupEvent {
    checkScreenshot(event);
    const { host, path } = hostAndPath(event.url);
    const result = this.db
      .prepare(
        `INSERT INTO warmup_events (plan_id, session_id, profile_id, at, kind, host, path, detail, screenshot)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(event.planId, event.sessionId, event.profileId, event.at, event.kind, host, path, event.detail ?? null, event.screenshot ?? null);
    return {
      id: String(result.lastInsertRowid),
      planId: event.planId,
      sessionId: event.sessionId,
      profileId: event.profileId,
      at: event.at,
      kind: event.kind,
      host,
      path,
      detail: event.detail ?? null,
      hasScreenshot: event.screenshot !== undefined,
    };
  }

  // Events in the order they were written. cursor is the last id, or null for an empty page.
  page(planId: string, query: EventPageQuery = {}): WarmupEventPage {
    const after = cursorId(query.after);
    const limit = pageLimit(query.limit);
    const profileId = query.profileId ?? null;
    const rows = this.db
      .prepare(`SELECT ${COLUMNS} FROM warmup_events WHERE plan_id = ? AND (? IS NULL OR profile_id = ?) AND id > ? ORDER BY id LIMIT ?`)
      .all(planId, profileId, profileId, after, limit) as EventRow[];
    const events = rows.map(toEvent);
    return { events, cursor: events.at(-1)?.id ?? null };
  }

  // null for an unknown id and for an event with no screenshot: both answer 404.
  screenshot(eventId: string): Buffer | null {
    if (!/^\d+$/.test(eventId)) return null;
    const row = this.db.prepare("SELECT screenshot FROM warmup_events WHERE id = ?").get(Number(eventId)) as { screenshot: Buffer | null } | undefined;
    return row?.screenshot ?? null;
  }

  pruneOlderThan(cutoffIso: string): number {
    return this.db.prepare("DELETE FROM warmup_events WHERE at < ?").run(cutoffIso).changes;
  }
}
