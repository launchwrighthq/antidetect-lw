// Member changes of spec 2.5 and 2.6 flow 4. Disable and remove end the
// user's sessions and wraps at once and mark the groups rotation_due.
import type { GroupGrant, GroupLevel, TeamMember, TeamRole } from "@antidetect/contracts";
import type { Queryable } from "../db/pool.ts";
import { notFound } from "../errors.ts";
import { dropUnreadableWraps, readableGroupIds, removeMachineAccess, userMachineIds } from "./keyAccess.ts";

interface MemberRow {
  id: string;
  email: string;
  role: TeamRole;
  disabledAt: Date | null;
}

const MEMBER_COLUMNS = `id, email, role, disabled_at AS "disabledAt"`;

async function grantsByUser(q: Queryable, userIds: string[]): Promise<Map<string, GroupGrant[]>> {
  const rows = await q.query<{ userId: string; groupId: string; level: GroupLevel }>(
    `SELECT user_id AS "userId", group_id AS "groupId", level FROM group_grants WHERE user_id = ANY($1) ORDER BY group_id`,
    [userIds],
  );
  const map = new Map<string, GroupGrant[]>();
  for (const row of rows) map.set(row.userId, [...(map.get(row.userId) ?? []), { groupId: row.groupId, level: row.level }]);
  return map;
}

function toMember(row: MemberRow, grants: GroupGrant[]): TeamMember {
  return { id: row.id, email: row.email, role: row.role, disabledAt: row.disabledAt?.toISOString() ?? null, grants };
}

export async function listMembers(q: Queryable): Promise<TeamMember[]> {
  const rows = await q.query<MemberRow>(`SELECT ${MEMBER_COLUMNS} FROM users ORDER BY created_at, email`);
  const grants = await grantsByUser(q, rows.map((row) => row.id));
  return rows.map((row) => toMember(row, grants.get(row.id) ?? []));
}

export async function getMember(q: Queryable, userId: string): Promise<TeamMember> {
  const [row] = await q.query<MemberRow>(`SELECT ${MEMBER_COLUMNS} FROM users WHERE id = $1`, [userId]);
  if (!row) throw notFound(`user ${userId}`);
  return toMember(row, (await grantsByUser(q, [userId])).get(userId) ?? []);
}

export async function changeRole(q: Queryable, userId: string, role: TeamRole): Promise<void> {
  await q.query("UPDATE users SET role = $2 WHERE id = $1", [userId, role]);
  await dropUnreadableWraps(q, userId);
}

export async function setDisabled(q: Queryable, userId: string, disabled: boolean, now: Date): Promise<void> {
  if (!disabled) {
    await q.query("UPDATE users SET disabled_at = NULL WHERE id = $1", [userId]);
    return;
  }
  const groups = await readableGroupIds(q, userId);
  await q.query("UPDATE users SET disabled_at = coalesce(disabled_at, $2) WHERE id = $1", [userId, now]);
  await q.query("DELETE FROM sessions WHERE user_id = $1", [userId]);
  await removeMachineAccess(q, await userMachineIds(q, userId), groups);
}

// Removal keeps the user row, so revisions and events still name the user.
export async function removeMember(q: Queryable, userId: string, now: Date): Promise<string[]> {
  const groups = await readableGroupIds(q, userId);
  await q.query("UPDATE users SET disabled_at = coalesce(disabled_at, $2) WHERE id = $1", [userId, now]);
  await q.query("DELETE FROM sessions WHERE user_id = $1", [userId]);
  const machineIds = await userMachineIds(q, userId);
  await q.query("UPDATE machines SET revoked_at = coalesce(revoked_at, $2) WHERE user_id = $1", [userId, now]);
  const affected = await removeMachineAccess(q, machineIds, groups);
  await q.query("DELETE FROM group_grants WHERE user_id = $1", [userId]);
  await q.query("UPDATE agent_tokens SET revoked_at = coalesce(revoked_at, $2) WHERE user_id = $1", [userId, now]);
  return affected;
}

export async function replaceGrants(q: Queryable, userId: string, grants: GroupGrant[]): Promise<void> {
  await q.query("DELETE FROM group_grants WHERE user_id = $1", [userId]);
  for (const grant of grants) {
    await q.query("INSERT INTO group_grants (group_id, user_id, level) VALUES ($1, $2, $3)", [
      grant.groupId,
      userId,
      grant.level,
    ]);
  }
  await dropUnreadableWraps(q, userId);
}

export async function transferOwnership(q: Queryable, fromUserId: string, toUserId: string): Promise<void> {
  await q.query("UPDATE users SET role = 'admin' WHERE id = $1", [fromUserId]);
  await q.query("UPDATE users SET role = 'owner' WHERE id = $1", [toUserId]);
}
