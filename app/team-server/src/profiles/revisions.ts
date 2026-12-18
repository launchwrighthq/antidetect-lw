// The revision chain of a profile (spec 2.8, 2.9, D11). A commit needs the
// head as its parent, and a live lock of this machine with this fence or no
// live lock, and a fence no older than the last acquire or checkout cancel.
import { randomUUID } from "node:crypto";
import type {
  CommitRevisionResponse,
  CreateRevisionRequest,
  CreateRevisionResponse,
  DownloadRevisionResponse,
  RevisionInfo,
} from "@antidetect/contracts";
import type { ServerContext } from "../context.ts";
import type { Queryable } from "../db/pool.ts";
import { badRequest, notFound, TeamHttpError } from "../errors.ts";
import { isLive, loadLock, loadProfile, type ProfileRow } from "./profileRows.ts";
import { staleFence } from "./runLocks.ts";

interface RevisionRow {
  rev: number;
  parentRev: number | null;
  objectKey: string;
  sizeBytes: number;
  sha256: string;
  keyVersion: number;
  machineId: string;
  state: "pending" | "committed";
}

function staleParent(profile: ProfileRow, parentRev: number): TeamHttpError {
  return new TeamHttpError(409, "stale_parent", `parent ${parentRev} is not the head ${profile.headRev}`, {
    headRev: profile.headRev,
  });
}

async function checkWriter(q: Queryable, ctx: ServerContext, profile: ProfileRow, machineId: string, fence: number) {
  const lock = await loadLock(q, profile.id);
  if (isLive(lock, ctx.now()) && (lock.machineId !== machineId || lock.fence !== fence)) {
    throw staleFence(`a live run lock of ${profile.id} belongs to fence ${lock.fence}`);
  }
  if (fence < profile.fenceSeq) {
    throw staleFence(`fence ${fence} is older than ${profile.fenceSeq}; the lock was taken or cancelled`);
  }
}

export function objectKeyFor(profileId: string, rev: number): string {
  return `revisions/${profileId}/${rev}-${randomUUID()}`;
}

export async function createRevision(
  ctx: ServerContext,
  profileId: string,
  writer: { userId: string; machineId: string },
  body: CreateRevisionRequest,
): Promise<CreateRevisionResponse> {
  const created = await ctx.db.tx(async (q) => {
    const current = await loadProfile(q, profileId, true);
    if (body.parentRev !== current.headRev) throw staleParent(current, body.parentRev);
    await checkWriter(q, ctx, current, writer.machineId, body.fence);
    const [next] = await q.query<{ rev: number }>(
      "SELECT COALESCE(MAX(rev), 0) + 1 AS rev FROM profile_revisions WHERE profile_id = $1",
      [profileId],
    );
    const rev = next!.rev;
    const objectKey = objectKeyFor(profileId, rev);
    await q.query(
      `INSERT INTO profile_revisions (profile_id, rev, parent_rev, object_key, size_bytes, sha256, key_version,
         machine_id, user_id, state, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'pending', $10)`,
      [
        profileId,
        rev,
        body.parentRev === 0 ? null : body.parentRev,
        objectKey,
        body.sizeBytes,
        body.sha256,
        body.keyVersion,
        writer.machineId,
        writer.userId,
        ctx.now(),
      ],
    );
    return { rev, objectKey };
  });
  return { rev: created.rev, uploadUrl: await ctx.store.presignPut(created.objectKey, body.sizeBytes) };
}

async function loadRevision(q: Queryable, profileId: string, rev: number): Promise<RevisionRow> {
  const [row] = await q.query<RevisionRow>(
    `SELECT rev, parent_rev AS "parentRev", object_key AS "objectKey", size_bytes::float8 AS "sizeBytes", sha256,
            key_version AS "keyVersion", machine_id AS "machineId", state
     FROM profile_revisions WHERE profile_id = $1 AND rev = $2`,
    [profileId, rev],
  );
  if (!row) throw notFound(`revision ${rev} of ${profileId}`);
  return row;
}

export async function commitRevision(
  ctx: ServerContext,
  profileId: string,
  rev: number,
  machineId: string,
  fence: number,
): Promise<CommitRevisionResponse> {
  return ctx.db.tx(async (q) => {
    const profile = await loadProfile(q, profileId, true);
    const revision = await loadRevision(q, profileId, rev);
    if (revision.state === "committed") {
      // A retried commit whose first answer was lost.
      if (profile.headRev === rev) return { headRev: rev };
      throw staleParent(profile, revision.parentRev ?? 0);
    }
    if (revision.machineId !== machineId) throw staleFence(`revision ${rev} was started by another machine`);
    if ((revision.parentRev ?? 0) !== profile.headRev) throw staleParent(profile, revision.parentRev ?? 0);
    await checkWriter(q, ctx, profile, machineId, fence);
    const stored = await ctx.store.head(revision.objectKey);
    if (!stored) throw notFound(`the archive of revision ${rev}; upload it before the commit`);
    if (stored.sizeBytes !== revision.sizeBytes) {
      throw badRequest(`the archive has ${stored.sizeBytes} bytes, the revision says ${revision.sizeBytes}`);
    }
    await q.query(
      "UPDATE profile_revisions SET state = 'committed', committed_at = $3 WHERE profile_id = $1 AND rev = $2",
      [profileId, rev, ctx.now()],
    );
    await q.query("UPDATE profiles SET head_rev = $2 WHERE id = $1", [profileId, rev]);
    return { headRev: rev };
  });
}

export async function listRevisions(q: Queryable, profileId: string): Promise<RevisionInfo[]> {
  const rows = await q.query<Omit<RevisionInfo, "createdAt"> & { createdAt: Date }>(
    `SELECT r.rev, r.parent_rev AS "parentRev", r.size_bytes::float8 AS "sizeBytes", r.sha256,
            r.key_version AS "keyVersion", r.machine_id AS "machineId", COALESCE(m.name, '') AS "machineName",
            r.user_id AS "userId", COALESCE(u.email, '') AS "userEmail", r.created_at AS "createdAt"
     FROM profile_revisions r
     LEFT JOIN machines m ON m.id = r.machine_id
     LEFT JOIN users u ON u.id = r.user_id
     WHERE r.profile_id = $1 AND r.state = 'committed'
     ORDER BY r.rev DESC`,
    [profileId],
  );
  return rows.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() }));
}

export async function downloadRevision(ctx: ServerContext, profileId: string, rev: number): Promise<DownloadRevisionResponse> {
  const revision = await loadRevision(ctx.db, profileId, rev);
  if (revision.state !== "committed") throw notFound(`committed revision ${rev} of ${profileId}`);
  return {
    url: await ctx.store.presignGet(revision.objectKey),
    sha256: revision.sha256,
    sizeBytes: revision.sizeBytes,
    keyVersion: revision.keyVersion,
  };
}
