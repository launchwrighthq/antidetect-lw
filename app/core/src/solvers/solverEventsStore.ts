// The solver_events table (captcha-solvers spec 2.9, D10): one row per solver
// try or logged captcha, the newest rows for the Solvers tab, today's counts
// and the 30-day prune of the startup. A row holds no key, token or URL path.

import { PROVIDER_IDS, type SolverDayCounts, type SolverEvent, type SolverEventInput } from "@antidetect/contracts";
import type { Db } from "@antidetect/profiles";
import type { SolverEventsSink } from "./types.ts";

export const EVENTS_LIMIT_DEFAULT = 50;
export const EVENTS_LIMIT_MAX = 500;
export const EVENT_RETENTION_DAYS = 30;

interface EventRow {
  id: number;
  profile_id: string;
  tab_id: string;
  at: string;
  host: string;
  kind: SolverEvent["kind"];
  solver_id: SolverEvent["solverId"];
  attempt: number;
  outcome: SolverEvent["outcome"];
  error_code: string | null;
  duration_ms: number;
  cost_cents: number;
  solver_mode: SolverEvent["mode"];
}

function toEvent(row: EventRow): SolverEvent {
  return {
    id: row.id,
    profileId: row.profile_id,
    tabId: row.tab_id,
    at: row.at,
    host: row.host,
    kind: row.kind,
    solverId: row.solver_id,
    mode: row.solver_mode,
    attempt: row.attempt,
    outcome: row.outcome,
    errorCode: row.error_code,
    durationMs: row.duration_ms,
    costCents: row.cost_cents,
  };
}

// Local midnight of the day of now, as ISO 8601 UTC text (2.2 "resets at local midnight").
export function localDayStart(now: Date): string {
  const start = new Date(now.getTime());
  start.setHours(0, 0, 0, 0);
  return start.toISOString();
}

const PAID_SOLVERS = PROVIDER_IDS.map((id) => `'${id}'`).join(", ");
// A paid try is a provider row that ran: solved or failed. A puzzle try writes
// one row for all its asks, so the cap counts it once (puzzle mode spec D8).
const PAID_TRY = `solver_id IN (${PAID_SOLVERS}) AND outcome IN ('solved', 'failed')`;

export class SolverEventsStore implements SolverEventsSink {
  constructor(private readonly db: Db) {}

  record(event: SolverEventInput): void {
    this.db
      .prepare(
        `INSERT INTO solver_events (profile_id, tab_id, at, host, kind, solver_id, attempt, outcome, error_code, duration_ms, cost_cents, solver_mode)
         VALUES (@profileId, @tabId, @at, @host, @kind, @solverId, @attempt, @outcome, @errorCode, @durationMs, @costCents, @mode)`,
      )
      .run({ ...event, durationMs: Math.round(event.durationMs) });
  }

  newest(limit: number = EVENTS_LIMIT_DEFAULT, profileId?: string): SolverEvent[] {
    if (!Number.isInteger(limit) || limit < 1 || limit > EVENTS_LIMIT_MAX) {
      throw new RangeError(`limit must be a whole number from 1 to ${EVENTS_LIMIT_MAX}, got ${String(limit)}`);
    }
    const where = profileId === undefined ? "" : "WHERE profile_id = @profileId";
    const rows = this.db
      .prepare(`SELECT * FROM solver_events ${where} ORDER BY id DESC LIMIT @limit`)
      .all({ limit, ...(profileId === undefined ? {} : { profileId }) }) as EventRow[];
    return rows.map(toEvent);
  }

  paidTriesSince(since: string): number {
    const row = this.db.prepare(`SELECT COUNT(*) AS n FROM solver_events WHERE at >= ? AND ${PAID_TRY}`).get(since) as { n: number };
    return row.n;
  }

  dayCounts(since: string, paidCap: number | null): SolverDayCounts {
    const row = this.db
      .prepare(
        `SELECT
           COALESCE(SUM(outcome = 'solved'), 0) AS solved,
           COALESCE(SUM(outcome = 'failed'), 0) AS failed,
           COALESCE(SUM(${PAID_TRY}), 0) AS paid,
           COALESCE(SUM(cost_cents), 0) AS cost
         FROM solver_events WHERE at >= ?`,
      )
      .get(since) as { solved: number; failed: number; paid: number; cost: number };
    return { solved: row.solved, failed: row.failed, paid: row.paid, costCents: row.cost, paidCap };
  }

  // Returns the number of rows deleted.
  deleteOlderThan(cutoff: string): number {
    return this.db.prepare("DELETE FROM solver_events WHERE at < ?").run(cutoff).changes;
  }

  pruneAtStartup(now: Date): number {
    return this.deleteOlderThan(new Date(now.getTime() - EVENT_RETENTION_DAYS * 86_400_000).toISOString());
  }
}
