// The run lock of spec 2.7 (D8 to D10) and the checkout lock of 2.12. Lease
// times use the server clock (ctx.now) only. Every write takes the profile row
// lock first, so acquires of one profile on any replica run one at a time.
import {
  TEAM_CHECKOUT_MAX_DAYS,
  TEAM_LOCK_LEASE_SECONDS,
  type AcquireLockResponse,
  type HeartbeatResponse,
  type LockKind,
} from "@antidetect/contracts";
import type { ServerContext } from "../context.ts";
import type { Queryable } from "../db/pool.ts";
import { notFound, TeamHttpError } from "../errors.ts";
import { isLive, loadLock, loadProfile, type LockRow } from "./profileRows.ts";

const DAY_SECONDS = 86_400;

export interface LockHolder {
  userId: string;
  machineId: string;
}

export function lockedElsewhere(lock: LockRow): TeamHttpError {
  const machineName = lock.machineName ?? lock.machineId;
  return new TeamHttpError(409, "locked_elsewhere", `the profile runs on ${machineName}`, {
    machineName,
    userName: lock.userEmail ?? lock.userId,
    since: lock.acquiredAt.toISOString(),
    kind: lock.kind,
    until: lock.expiresAt.toISOString(),
  });
}

export function staleFence(message: string): TeamHttpError {
  return new TeamHttpError(409, "stale_fence", message);
}

export function checkoutSeconds(days: number | undefined): number {
  if (days === undefined || !Number.isInteger(days) || days < 1 || days > TEAM_CHECKOUT_MAX_DAYS) {
    throw new TeamHttpError(422, "checkout_too_long", `a checkout lasts 1 to ${TEAM_CHECKOUT_MAX_DAYS} days`, {
      maxDays: TEAM_CHECKOUT_MAX_DAYS,
    });
  }
  return days * DAY_SECONDS;
}

interface AcquireInput {
  kind: LockKind;
  seconds: number;
  // force: take only a stale lock, never a live one of any machine (D10).
  force: boolean;
}

async function acquireIn(q: Queryable, ctx: ServerContext, profileId: string, holder: LockHolder, input: AcquireInput) {
  const now = ctx.now();
  const [bumped] = await q.query<{ fence: number }>(
    "UPDATE profiles SET fence_seq = fence_seq + 1 WHERE id = $1 AND deleted_at IS NULL RETURNING fence_seq::int AS fence",
    [profileId],
  );
  if (!bumped) throw notFound(`profile ${profileId}`);
  const current = await loadLock(q, profileId);
  if (input.force && isLive(current, now)) throw lockedElsewhere(current);
  const expiresAt = new Date(now.getTime() + input.seconds * 1000);
  const [won] = await q.query<{ fence: number; expiresAt: Date }>(
    `INSERT INTO run_locks (profile_id, kind, machine_id, user_id, fence, acquired_at, renewed_at, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, $6, $7)
     ON CONFLICT (profile_id) DO UPDATE SET kind = excluded.kind, machine_id = excluded.machine_id,
       user_id = excluded.user_id, fence = excluded.fence, acquired_at = excluded.acquired_at,
       renewed_at = excluded.renewed_at, expires_at = excluded.expires_at, stop_requested_by = NULL
     WHERE run_locks.expires_at < excluded.acquired_at OR run_locks.machine_id = excluded.machine_id
     RETURNING fence::int AS fence, expires_at AS "expiresAt"`,
    [profileId, input.kind, holder.machineId, holder.userId, bumped.fence, now, expiresAt],
  );
  if (!won) throw lockedElsewhere(current!);
  return { fence: won.fence, expiresAt: won.expiresAt.toISOString(), kind: input.kind } satisfies AcquireLockResponse;
}

// No row from the upsert means a live lock of another machine; the throw rolls
// the fence bump back with the rest of the transaction.
export function acquireLock(
  ctx: ServerContext,
  profileId: string,
  holder: LockHolder,
  kind: LockKind,
  days?: number,
): Promise<AcquireLockResponse> {
  const seconds = kind === "checkout" ? checkoutSeconds(days) : TEAM_LOCK_LEASE_SECONDS;
  return ctx.db.tx((q) => acquireIn(q, ctx, profileId, holder, { kind, seconds, force: false }));
}

export function forceTakeLock(ctx: ServerContext, profileId: string, holder: LockHolder): Promise<AcquireLockResponse> {
  return ctx.db.tx((q) =>
    acquireIn(q, ctx, profileId, holder, { kind: "run", seconds: TEAM_LOCK_LEASE_SECONDS, force: true }),
  );
}

export async function heartbeat(
  ctx: ServerContext,
  profileId: string,
  machineId: string,
  fence: number,
): Promise<HeartbeatResponse> {
  const now = ctx.now();
  const [row] = await ctx.db.query<{ expiresAt: Date; stopRequested: boolean }>(
    `UPDATE run_locks SET renewed_at = $4, expires_at = $5
     WHERE profile_id = $1 AND machine_id = $2 AND fence = $3 AND kind = 'run' AND expires_at >= $4
     RETURNING expires_at AS "expiresAt", stop_requested_by IS NOT NULL AS "stopRequested"`,
    [profileId, machineId, fence, now, new Date(now.getTime() + TEAM_LOCK_LEASE_SECONDS * 1000)],
  );
  if (!row) throw staleFence(`this machine no longer holds the run lock of ${profileId} with fence ${fence}`);
  return { expiresAt: row.expiresAt.toISOString(), stopRequested: row.stopRequested };
}

// Idempotent: releasing a lock that is already gone answers normally.
export async function releaseLock(ctx: ServerContext, profileId: string, machineId: string, fence: number) {
  const deleted = await ctx.db.query(
    "DELETE FROM run_locks WHERE profile_id = $1 AND machine_id = $2 AND fence = $3 RETURNING profile_id",
    [profileId, machineId, fence],
  );
  if (deleted.length === 1) return;
  const current = await loadLock(ctx.db, profileId);
  if (current) throw staleFence(`the run lock of ${profileId} has fence ${current.fence} on another holder`);
}

// Asks a live holder to stop and upload (D10); its next heartbeat answer
// carries stopRequested.
export async function requestStop(ctx: ServerContext, lock: LockRow, profileId: string, requesterId: string) {
  if (lock.kind === "checkout") throw lockedElsewhere(lock);
  const updated = await ctx.db.query(
    `UPDATE run_locks SET stop_requested_by = $3
     WHERE profile_id = $1 AND fence = $2 AND expires_at >= $4 RETURNING profile_id`,
    [profileId, lock.fence, requesterId, ctx.now()],
  );
  if (updated.length === 0) throw notFound(`a live run lock of ${profileId}`);
}

// An admin cancel of a checkout (spec 2.12). The fence bump makes the
// holder's later commit fail with stale_fence.
export function cancelCheckout(ctx: ServerContext, profileId: string): Promise<void> {
  return ctx.db.tx(async (q) => {
    await loadProfile(q, profileId, true);
    const deleted = await q.query(
      "DELETE FROM run_locks WHERE profile_id = $1 AND kind = 'checkout' RETURNING profile_id",
      [profileId],
    );
    if (deleted.length === 0) throw notFound(`a checkout of ${profileId}`);
    await q.query("UPDATE profiles SET fence_seq = fence_seq + 1 WHERE id = $1", [profileId]);
  });
}
