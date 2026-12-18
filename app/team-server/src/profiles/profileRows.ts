// Reads of one profile and its run lock, shared by the lock, record and
// revision services. forUpdate takes the profile row lock inside a transaction.
import type { Queryable } from "../db/pool.ts";
import { notFound } from "../errors.ts";

export interface ProfileRow {
  id: string;
  groupId: string;
  recordVersion: number;
  keyVersion: number;
  headRev: number;
  fenceSeq: number;
  deletedAt: Date | null;
}

export interface LockRow {
  kind: "run" | "checkout";
  machineId: string;
  machineName: string | null;
  userId: string;
  userEmail: string | null;
  fence: number;
  acquiredAt: Date;
  expiresAt: Date;
  stopRequestedBy: string | null;
}

export async function loadProfile(q: Queryable, id: string, forUpdate = false): Promise<ProfileRow> {
  const [row] = await q.query<ProfileRow>(
    `SELECT id, group_id AS "groupId", record_version AS "recordVersion", key_version AS "keyVersion",
            head_rev AS "headRev", fence_seq::int AS "fenceSeq", deleted_at AS "deletedAt"
     FROM profiles WHERE id = $1 ${forUpdate ? "FOR UPDATE" : ""}`,
    [id],
  );
  if (!row || row.deletedAt !== null) throw notFound(`profile ${id}`);
  return row;
}

export async function loadLock(q: Queryable, profileId: string): Promise<LockRow | null> {
  const [row] = await q.query<LockRow>(
    `SELECT l.kind, l.machine_id AS "machineId", m.name AS "machineName", l.user_id AS "userId",
            u.email AS "userEmail", l.fence::int AS fence, l.acquired_at AS "acquiredAt",
            l.expires_at AS "expiresAt", l.stop_requested_by AS "stopRequestedBy"
     FROM run_locks l
     LEFT JOIN machines m ON m.id = l.machine_id
     LEFT JOIN users u ON u.id = l.user_id
     WHERE l.profile_id = $1`,
    [profileId],
  );
  return row ?? null;
}

// A lock is live until its lease passes (spec 2.7: stale = expires_at < now).
export function isLive(lock: LockRow | null, now: Date): lock is LockRow {
  return lock !== null && lock.expiresAt.getTime() >= now.getTime();
}
