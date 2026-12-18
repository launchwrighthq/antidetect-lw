// Who may hold which group key (spec 2.6 flows 3 and 4). Removing access
// deletes sessions and wraps at once and marks the group rotation_due, so the
// next online admin core makes key version N+1.
import type { Queryable } from "../db/pool.ts";

// Owner and admin read every group; a member or viewer reads granted groups.
export const READABLE_GROUPS_SQL = `
  SELECT g.id FROM groups g, users u
  WHERE u.id = $1 AND u.disabled_at IS NULL
    AND (u.role IN ('owner', 'admin')
         OR EXISTS (SELECT 1 FROM group_grants gg WHERE gg.group_id = g.id AND gg.user_id = u.id))`;

export async function readableGroupIds(q: Queryable, userId: string): Promise<string[]> {
  const rows = await q.query<{ id: string }>(READABLE_GROUPS_SQL, [userId]);
  return rows.map((row) => row.id);
}

export async function markRotationDue(q: Queryable, groupIds: string[]): Promise<void> {
  if (groupIds.length === 0) return;
  await q.query(
    `UPDATE group_keys gk SET rotation_due = true
     FROM (SELECT group_id, max(version) AS version FROM group_keys WHERE group_id = ANY($1) GROUP BY group_id) cur
     WHERE gk.group_id = cur.group_id AND gk.version = cur.version`,
    [groupIds],
  );
}

async function deleteWraps(q: Queryable, where: string, params: unknown[]): Promise<string[]> {
  const rows = await q.query<{ groupId: string }>(
    `DELETE FROM key_wraps WHERE ${where} RETURNING group_id AS "groupId"`,
    params,
  );
  return [...new Set(rows.map((row) => row.groupId))];
}

// A revoked machine or a removed user: no session, no wrap, rotation due.
export async function removeMachineAccess(q: Queryable, machineIds: string[], extraGroupIds: string[] = []): Promise<string[]> {
  await q.query("DELETE FROM sessions WHERE machine_id = ANY($1)", [machineIds]);
  const groups = await deleteWraps(q, "machine_id = ANY($1)", [machineIds]);
  const affected = [...new Set([...groups, ...extraGroupIds])];
  await markRotationDue(q, affected);
  return affected;
}

// After a role or grant change: drop the wraps of groups the user no longer reads.
export async function dropUnreadableWraps(q: Queryable, userId: string): Promise<string[]> {
  const groups = await deleteWraps(
    q,
    `machine_id IN (SELECT id FROM machines WHERE user_id = $1) AND group_id NOT IN (${READABLE_GROUPS_SQL})`,
    [userId],
  );
  await markRotationDue(q, groups);
  return groups;
}

export async function userMachineIds(q: Queryable, userId: string): Promise<string[]> {
  const rows = await q.query<{ id: string }>("SELECT id FROM machines WHERE user_id = $1", [userId]);
  return rows.map((row) => row.id);
}
