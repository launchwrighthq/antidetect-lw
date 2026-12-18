// The warmup_sessions table (spec 2.3, D2). Every change of state is one
// statement or one transaction, so two replicas on one database never run a
// session twice. A final state is done, stopped, failed or missed.

import { randomUUID } from "node:crypto";
import type { Db } from "@antidetect/profiles";
import type { WarmupProfileProgress, WarmupSession, WarmupSessionState, WarmupStopReason } from "@antidetect/contracts";

export const FINAL_SESSION_STATES: readonly WarmupSessionState[] = ["done", "stopped", "failed", "missed"];
// An interrupted session runs again only when this much of its window remains.
export const RESUME_MIN_WINDOW_MS = 5 * 60_000;

export interface NewSessionRow {
  id: string;
  planId: string;
  profileId: string;
  day: number;
  dueAt: string;
  windowEndAt: string;
  budgetMs: number;
}

// spentMs and pages are the counters of this run; finish adds them to the row.
export interface SessionFinish {
  state: "done" | "stopped" | "failed";
  stopReason: WarmupStopReason | null;
  spentMs: number;
  pages: number;
  hosts: string[];
  cookieCount: number | null;
  endedAt: string;
}

interface SessionRow {
  id: string;
  plan_id: string;
  profile_id: string;
  day: number;
  state: WarmupSessionState;
  owner: string | null;
  claim_expires_at: string | null;
  due_at: string;
  window_end_at: string;
  budget_ms: number;
  spent_ms: number;
  pages: number;
  hosts_json: string;
  cookie_count: number | null;
  stop_reason: WarmupStopReason | null;
  started_at: string | null;
  ended_at: string | null;
}

export const FINAL_STATES_SQL = `(${FINAL_SESSION_STATES.map((state) => `'${state}'`).join(", ")})`;
const ACTIVE_SQL = "('claimed', 'running')";

export function newWarmupSessionId(): string {
  return `warmup-session-${randomUUID()}`;
}

function toSession(row: SessionRow): WarmupSession {
  return {
    id: row.id,
    planId: row.plan_id,
    profileId: row.profile_id,
    day: row.day,
    state: row.state,
    dueAt: row.due_at,
    windowEndAt: row.window_end_at,
    budgetMs: row.budget_ms,
    spentMs: row.spent_ms,
    pages: row.pages,
    hosts: JSON.parse(row.hosts_json) as string[],
    cookieCount: row.cookie_count,
    stopReason: row.stop_reason,
    startedAt: row.started_at,
    endedAt: row.ended_at,
  };
}

function profileProgress(profileId: string, sessions: WarmupSession[]): WarmupProfileProgress {
  const hosts = new Set(sessions.flatMap((session) => session.hosts));
  const ended = sessions.filter((session) => session.endedAt !== null).sort((a, b) => (a.endedAt as string).localeCompare(b.endedAt as string));
  const lastCookies = ended.filter((session) => session.cookieCount !== null).at(-1);
  const lastStop = ended.filter((session) => session.stopReason !== null).at(-1);
  const next = sessions.filter((session) => session.state === "due").sort((a, b) => a.dueAt.localeCompare(b.dueAt))[0];
  return {
    profileId,
    done: sessions.filter((session) => session.state === "done").length,
    total: sessions.length,
    minutes: Math.round(sessions.reduce((sum, session) => sum + session.spentMs, 0) / 60_000),
    distinctHosts: hosts.size,
    cookieCount: lastCookies?.cookieCount ?? null,
    lastStopReason: lastStop?.stopReason ?? null,
    paused: sessions.some((session) => session.state === "paused"),
    nextAt: next?.dueAt ?? null,
  };
}

export class WarmupSessionStore {
  constructor(private readonly db: Db) {}

  insertMany(rows: readonly NewSessionRow[]): void {
    const insert = this.db.prepare(
      `INSERT INTO warmup_sessions (id, plan_id, profile_id, day, state, due_at, window_end_at, budget_ms)
       VALUES (@id, @planId, @profileId, @day, 'due', @dueAt, @windowEndAt, @budgetMs)`,
    );
    this.db.transaction(() => {
      for (const row of rows) insert.run(row);
    })();
  }

  get(id: string): WarmupSession | null {
    const row = this.db.prepare("SELECT * FROM warmup_sessions WHERE id = ?").get(id) as SessionRow | undefined;
    return row ? toSession(row) : null;
  }

  forPlan(planId: string): WarmupSession[] {
    const rows = this.db.prepare("SELECT * FROM warmup_sessions WHERE plan_id = ? ORDER BY due_at, profile_id").all(planId) as SessionRow[];
    return rows.map(toSession);
  }

  forProfile(profileId: string): WarmupSession[] {
    const rows = this.db.prepare("SELECT * FROM warmup_sessions WHERE profile_id = ? ORDER BY due_at").all(profileId) as SessionRow[];
    return rows.map(toSession);
  }

  // Spec 2.3 step 4. Zero changed rows means another core won the claim.
  claim(id: string, owner: string, expiresAt: string): boolean {
    const result = this.db
      .prepare("UPDATE warmup_sessions SET state = 'claimed', owner = ?, claim_expires_at = ? WHERE id = ? AND state = 'due'")
      .run(owner, expiresAt, id);
    return result.changes === 1;
  }

  // A session that ran before an interruption keeps its first start time.
  markRunning(id: string, startedAt: string): boolean {
    const result = this.db
      .prepare("UPDATE warmup_sessions SET state = 'running', started_at = COALESCE(started_at, ?) WHERE id = ? AND state = 'claimed'")
      .run(startedAt, id);
    return result.changes === 1;
  }

  renewClaims(owner: string, expiresAt: string): number {
    return this.db
      .prepare(`UPDATE warmup_sessions SET claim_expires_at = ? WHERE owner = ? AND state IN ${ACTIVE_SQL}`)
      .run(expiresAt, owner).changes;
  }

  // Spec 2.3 step 2. The engine of an expired claim died with its core. The
  // time used counts up to the claim expiry, at most one claim period too much,
  // and moves from budget_ms to spent_ms: budget_ms is the budget of the next run.
  recoverExpired(now: Date): number {
    const nowIso = now.toISOString();
    const resumeBy = new Date(now.getTime() + RESUME_MIN_WINDOW_MS).toISOString();
    const used = `MIN(budget_ms, CASE WHEN started_at IS NULL THEN 0
      ELSE MAX(0, CAST(ROUND((julianday(claim_expires_at) - julianday(started_at)) * 86400000) AS INTEGER)) END)`;
    return this.db.transaction(() => {
      const interrupted = this.db
        .prepare(
          `UPDATE warmup_sessions SET state = 'interrupted', owner = NULL, claim_expires_at = NULL,
             spent_ms = spent_ms + ${used}, budget_ms = budget_ms - ${used}
           WHERE state IN ${ACTIVE_SQL} AND claim_expires_at < ?`,
        )
        .run(nowIso).changes;
      if (interrupted === 0) return 0;
      this.db.prepare("UPDATE warmup_sessions SET state = 'due' WHERE state = 'interrupted' AND window_end_at >= ?").run(resumeBy);
      this.db.prepare("UPDATE warmup_sessions SET state = 'missed' WHERE state = 'interrupted'").run();
      return interrupted;
    })();
  }

  // A core that stops ends its engines, which is step 2 with a known time used:
  // the run's counters land, and the session is due again or missed.
  interrupt(id: string, run: Omit<SessionFinish, "state" | "stopReason">, now: Date): boolean {
    const current = this.get(id);
    if (!current) throw new Error(`warm-up session ${id} does not exist; it cannot be interrupted`);
    const used = Math.min(current.budgetMs, run.spentMs);
    const resumeBy = new Date(now.getTime() + RESUME_MIN_WINDOW_MS).toISOString();
    const result = this.db
      .prepare(
        `UPDATE warmup_sessions SET
           state = CASE WHEN window_end_at >= @resumeBy THEN 'due' ELSE 'missed' END,
           spent_ms = spent_ms + @used, budget_ms = budget_ms - @used, pages = pages + @pages, hosts_json = @hostsJson,
           cookie_count = COALESCE(@cookieCount, cookie_count), owner = NULL, claim_expires_at = NULL
         WHERE id = @id AND state IN ${ACTIVE_SQL}`,
      )
      .run({ id, used, resumeBy, pages: run.pages, hostsJson: JSON.stringify([...new Set([...current.hosts, ...run.hosts])]), cookieCount: run.cookieCount });
    return result.changes === 1;
  }

  // Spec 2.3 step 3.
  missEnded(now: Date): number {
    return this.db.prepare("UPDATE warmup_sessions SET state = 'missed' WHERE state = 'due' AND window_end_at <= ?").run(now.toISOString()).changes;
  }

  // Due sessions whose profile has no session claimed or running on any core.
  due(now: Date, limit: number): WarmupSession[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM warmup_sessions s WHERE s.state = 'due' AND s.due_at <= ?
           AND NOT EXISTS (SELECT 1 FROM warmup_sessions r WHERE r.profile_id = s.profile_id AND r.state IN ${ACTIVE_SQL})
         ORDER BY s.due_at, s.id LIMIT ?`,
      )
      .all(now.toISOString(), limit) as SessionRow[];
    return rows.map(toSession);
  }

  activeCount(owner: string): number {
    const row = this.db.prepare(`SELECT COUNT(*) AS count FROM warmup_sessions WHERE owner = ? AND state IN ${ACTIVE_SQL}`).get(owner) as { count: number };
    return row.count;
  }

  // A claimed session whose profile turned out busy goes back to due.
  release(id: string): boolean {
    return this.db.prepare("UPDATE warmup_sessions SET state = 'due', owner = NULL, claim_expires_at = NULL WHERE id = ? AND state = 'claimed'").run(id).changes === 1;
  }

  // The counters always land. The state lands only from claimed or running, so
  // a stop by the user or a plan stop that came first keeps its state.
  finish(id: string, end: SessionFinish): void {
    const current = this.get(id);
    if (!current) throw new Error(`warm-up session ${id} does not exist; it cannot finish`);
    const hosts = [...new Set([...current.hosts, ...end.hosts])];
    this.db
      .prepare(
        `UPDATE warmup_sessions SET
           state = CASE WHEN state IN ${ACTIVE_SQL} THEN @state ELSE state END,
           stop_reason = CASE WHEN state IN ${ACTIVE_SQL} THEN @stopReason ELSE stop_reason END,
           spent_ms = spent_ms + @spentMs, pages = pages + @pages, hosts_json = @hostsJson,
           cookie_count = COALESCE(@cookieCount, cookie_count), ended_at = @endedAt,
           owner = NULL, claim_expires_at = NULL
         WHERE id = @id`,
      )
      .run({ id, state: end.state, stopReason: end.stopReason, spentMs: end.spentMs, pages: end.pages, hostsJson: JSON.stringify(hosts), cookieCount: end.cookieCount, endedAt: end.endedAt });
  }

  pauseProfile(planId: string, profileId: string): number {
    return this.db.prepare("UPDATE warmup_sessions SET state = 'paused' WHERE plan_id = ? AND profile_id = ? AND state = 'due'").run(planId, profileId).changes;
  }

  // A paused session whose window ended meanwhile is missed.
  resumeProfile(planId: string, profileId: string, now: Date): number {
    const nowIso = now.toISOString();
    return this.db.transaction(() => {
      this.db.prepare("UPDATE warmup_sessions SET state = 'missed' WHERE plan_id = ? AND profile_id = ? AND state = 'paused' AND window_end_at <= ?").run(planId, profileId, nowIso);
      return this.db.prepare("UPDATE warmup_sessions SET state = 'due' WHERE plan_id = ? AND profile_id = ? AND state = 'paused'").run(planId, profileId).changes;
    })();
  }

  // Ends every session that is not final. A running one keeps its owner until
  // its runner calls finish, which then writes the counters only.
  stopPending(planId: string, profileId: string | null, reason: WarmupStopReason): number {
    return this.db
      .prepare(
        `UPDATE warmup_sessions SET state = 'stopped', stop_reason = ?
         WHERE plan_id = ? AND (? IS NULL OR profile_id = ?) AND state NOT IN ${FINAL_STATES_SQL}`,
      )
      .run(reason, planId, profileId, profileId).changes;
  }

  // Return visits (spec 2.6): the hosts of this profile's earlier sessions, newest first.
  visitedUrls(profileId: string): string[] {
    const rows = this.db
      .prepare("SELECT hosts_json FROM warmup_sessions WHERE profile_id = ? AND state IN ('done', 'stopped', 'failed') ORDER BY ended_at DESC")
      .all(profileId) as Array<{ hosts_json: string }>;
    const hosts = new Set(rows.flatMap((row) => JSON.parse(row.hosts_json) as string[]));
    return [...hosts].map((host) => `https://${host}/`);
  }

  // One entry per profile, in the plan's profile order.
  progress(planId: string): WarmupProfileProgress[] {
    const plan = this.db.prepare("SELECT profile_ids_json FROM warmup_plans WHERE id = ?").get(planId) as { profile_ids_json: string } | undefined;
    if (!plan) throw new Error(`warm-up plan ${planId} does not exist; no progress to read`);
    const sessions = this.forPlan(planId);
    const profileIds = JSON.parse(plan.profile_ids_json) as string[];
    return profileIds.map((profileId) => profileProgress(profileId, sessions.filter((session) => session.profileId === profileId)));
  }
}
