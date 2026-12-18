// The team profile rows: the list with lock state, create, the encrypted
// record and the soft delete. record_ct is ciphertext the server never reads.
import type {
  CreateProfileRequest,
  ListProfilesResponse,
  LockKind,
  TeamProfileState,
  UpdateRecordRequest,
  UpdateRecordResponse,
} from "@antidetect/contracts";
import type { ServerContext } from "../context.ts";
import { notFound, TeamHttpError } from "../errors.ts";

interface ListRow {
  id: string;
  groupId: string;
  recordCt: string;
  recordVersion: number;
  keyVersion: number;
  headRev: number;
  headSizeBytes: number | null;
  deletedAt: Date | null;
  lockKind: LockKind | null;
  lockMachineId: string | null;
  lockMachineName: string | null;
  lockUserId: string | null;
  lockUserEmail: string | null;
  lockAcquiredAt: Date | null;
  lockExpiresAt: Date | null;
  stopRequested: boolean | null;
}

function toState(row: ListRow, now: Date): TeamProfileState {
  const lock =
    row.lockKind === null
      ? null
      : {
          kind: row.lockKind,
          machineId: row.lockMachineId!,
          machineName: row.lockMachineName ?? row.lockMachineId!,
          userId: row.lockUserId!,
          userName: row.lockUserEmail ?? row.lockUserId!,
          acquiredAt: row.lockAcquiredAt!.toISOString(),
          expiresAt: row.lockExpiresAt!.toISOString(),
          stale: row.lockExpiresAt!.getTime() < now.getTime(),
          stopRequested: row.stopRequested === true,
        };
  return {
    id: row.id,
    groupId: row.groupId,
    recordCt: row.recordCt,
    recordVersion: row.recordVersion,
    keyVersion: row.keyVersion,
    headRev: row.headRev,
    headSizeBytes: row.headSizeBytes,
    deletedAt: row.deletedAt === null ? null : row.deletedAt.toISOString(),
    lock,
  };
}

const LIST_SQL = `
  SELECT p.id, p.group_id AS "groupId", p.record_ct AS "recordCt", p.record_version AS "recordVersion",
         p.key_version AS "keyVersion", p.head_rev AS "headRev", hr.size_bytes::float8 AS "headSizeBytes",
         p.deleted_at AS "deletedAt", l.kind AS "lockKind", l.machine_id AS "lockMachineId",
         m.name AS "lockMachineName", l.user_id AS "lockUserId", u.email AS "lockUserEmail",
         l.acquired_at AS "lockAcquiredAt", l.expires_at AS "lockExpiresAt",
         l.stop_requested_by IS NOT NULL AS "stopRequested"
  FROM profiles p
  LEFT JOIN profile_revisions hr ON hr.profile_id = p.id AND hr.rev = p.head_rev
  LEFT JOIN run_locks l ON l.profile_id = p.id
  LEFT JOIN machines m ON m.id = l.machine_id
  LEFT JOIN users u ON u.id = l.user_id`;

// The whole visible list on every call; cursor is the server time of the
// answer. Deleted profiles stay listed until the purge, so a core sees them go.
export async function listProfiles(ctx: ServerContext, groups: "all" | string[]): Promise<ListProfilesResponse> {
  const now = ctx.now();
  const rows =
    groups === "all"
      ? await ctx.db.query<ListRow>(`${LIST_SQL} ORDER BY p.id`)
      : await ctx.db.query<ListRow>(`${LIST_SQL} WHERE p.group_id = ANY($1::text[]) ORDER BY p.id`, [groups]);
  return { cursor: now.toISOString(), profiles: rows.map((row) => toState(row, now)) };
}

export async function getProfileState(ctx: ServerContext, id: string): Promise<TeamProfileState> {
  const [row] = await ctx.db.query<ListRow>(`${LIST_SQL} WHERE p.id = $1`, [id]);
  if (!row) throw notFound(`profile ${id}`);
  return toState(row, ctx.now());
}

export async function createProfile(ctx: ServerContext, body: CreateProfileRequest, userId: string) {
  const [group] = await ctx.db.query("SELECT id FROM groups WHERE id = $1", [body.groupId]);
  if (!group) throw notFound(`group ${body.groupId}`);
  const inserted = await ctx.db.query(
    `INSERT INTO profiles (id, group_id, record_ct, key_version, created_by, created_at)
     VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (id) DO NOTHING RETURNING id`,
    [body.id, body.groupId, body.recordCt, body.keyVersion, userId, ctx.now()],
  );
  if (inserted.length === 0) throw new TeamHttpError(409, "record_changed", `profile ${body.id} exists already`);
  return getProfileState(ctx, body.id);
}

export async function updateRecord(ctx: ServerContext, id: string, body: UpdateRecordRequest): Promise<UpdateRecordResponse> {
  const [row] = await ctx.db.query<{ recordVersion: number }>(
    `UPDATE profiles SET record_ct = $2, key_version = $3, record_version = record_version + 1
     WHERE id = $1 AND record_version = $4 AND deleted_at IS NULL
     RETURNING record_version AS "recordVersion"`,
    [id, body.recordCt, body.keyVersion, body.expectedRecordVersion],
  );
  if (row) return { recordVersion: row.recordVersion };
  const [current] = await ctx.db.query<{ recordVersion: number }>(
    `SELECT record_version AS "recordVersion" FROM profiles WHERE id = $1 AND deleted_at IS NULL`,
    [id],
  );
  if (!current) throw notFound(`profile ${id}`);
  throw new TeamHttpError(409, "record_changed", `the record is at version ${current.recordVersion}`, {
    recordVersion: current.recordVersion,
  });
}

export async function deleteProfile(ctx: ServerContext, id: string): Promise<void> {
  await ctx.db.query("UPDATE profiles SET deleted_at = $2 WHERE id = $1 AND deleted_at IS NULL", [id, ctx.now()]);
}
