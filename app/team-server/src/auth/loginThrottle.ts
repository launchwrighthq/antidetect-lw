// The login block of spec 2.2: ten failures for one e-mail within 15 minutes
// block the next login for 15 minutes after the tenth. The count lives in
// login_attempts, so every replica gives the same answer.
import { TEAM_LOGIN_MAX_FAILURES, TEAM_LOGIN_WINDOW_MINUTES } from "@antidetect/contracts";
import type { Queryable } from "../db/pool.ts";

const WINDOW_MS = TEAM_LOGIN_WINDOW_MINUTES * 60_000;

// Answers the end of the block, or null when a login may proceed. Only
// failures after the last success count.
export async function loginBlockedUntil(q: Queryable, email: string, now: Date): Promise<Date | null> {
  const failures = await q.query<{ at: Date }>(
    `SELECT at FROM login_attempts
     WHERE email = $1 AND NOT ok AND at <= $2
       AND at > coalesce((SELECT max(at) FROM login_attempts WHERE email = $1 AND ok), '-infinity')
     ORDER BY at DESC LIMIT $3`,
    [email, now, TEAM_LOGIN_MAX_FAILURES],
  );
  if (failures.length < TEAM_LOGIN_MAX_FAILURES) return null;
  const newest = failures[0]!.at.getTime();
  const oldest = failures[failures.length - 1]!.at.getTime();
  if (newest - oldest > WINDOW_MS) return null;
  const until = newest + WINDOW_MS;
  return until > now.getTime() ? new Date(until) : null;
}

export async function recordLoginAttempt(q: Queryable, email: string, ok: boolean, now: Date): Promise<void> {
  await q.query("INSERT INTO login_attempts (email, at, ok) VALUES ($1, $2, $3)", [email, now, ok]);
}
