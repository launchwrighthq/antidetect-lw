// Stores group key wraps that a core made (spec 2.6). The server cannot check
// the ciphertext; it checks the target: an existing key version, and an
// approved machine whose user may read the group, or the recovery key.
import type { KeyWrap } from "@antidetect/contracts";
import type { Queryable } from "../db/pool.ts";
import { badRequest } from "../errors.ts";
import { readableGroupIds } from "./keyAccess.ts";

interface MachineTarget {
  userId: string;
  approved: boolean;
  revoked: boolean;
}

async function machineTarget(q: Queryable, machineId: string): Promise<MachineTarget | null> {
  const [row] = await q.query<MachineTarget>(
    `SELECT user_id AS "userId", approved_at IS NOT NULL AS approved, revoked_at IS NOT NULL AS revoked
     FROM machines WHERE id = $1`,
    [machineId],
  );
  return row ?? null;
}

async function checkWrap(q: Queryable, wrap: KeyWrap): Promise<void> {
  const [key] = await q.query("SELECT 1 FROM group_keys WHERE group_id = $1 AND version = $2", [
    wrap.groupId,
    wrap.version,
  ]);
  if (!key) throw badRequest(`group ${wrap.groupId} has no key version ${wrap.version}`);
  if (wrap.machineId === null) return;
  const target = await machineTarget(q, wrap.machineId);
  if (!target || !target.approved || target.revoked) {
    throw badRequest(`machine ${wrap.machineId} is not an approved machine`);
  }
  if (!(await readableGroupIds(q, target.userId)).includes(wrap.groupId)) {
    throw badRequest(`the user of machine ${wrap.machineId} may not read group ${wrap.groupId}`);
  }
}

export async function storeWraps(q: Queryable, wraps: KeyWrap[]): Promise<void> {
  for (const wrap of wraps) {
    await checkWrap(q, wrap);
    if (wrap.machineId === null) {
      await q.query(
        `INSERT INTO key_wraps (group_id, version, recovery, wrapped) VALUES ($1, $2, true, $3)
         ON CONFLICT (group_id, version) WHERE recovery DO UPDATE SET wrapped = excluded.wrapped`,
        [wrap.groupId, wrap.version, wrap.wrapped],
      );
    } else {
      await q.query(
        `INSERT INTO key_wraps (group_id, version, machine_id, wrapped) VALUES ($1, $2, $3, $4)
         ON CONFLICT (group_id, version, machine_id) WHERE machine_id IS NOT NULL
         DO UPDATE SET wrapped = excluded.wrapped`,
        [wrap.groupId, wrap.version, wrap.machineId, wrap.wrapped],
      );
    }
  }
}

export function toKeyWrap(row: { groupId: string; version: number; machineId: string | null; wrapped: string }): KeyWrap {
  return { groupId: row.groupId, version: row.version, machineId: row.machineId, wrapped: row.wrapped };
}
