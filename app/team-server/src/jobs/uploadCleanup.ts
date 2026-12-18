import type { ServerContext } from "../context.ts";
import { deleteRevisions, type RevisionRef } from "./revisionObjects.ts";

export const PENDING_UPLOAD_HOURS = 24;

// Deletes revisions that never committed within PENDING_UPLOAD_HOURS.
export async function cleanUploads(ctx: ServerContext): Promise<void> {
  const stale = await ctx.db.query<RevisionRef>(
    `SELECT profile_id, rev, object_key FROM profile_revisions
     WHERE state = 'pending' AND created_at < $1::timestamptz - make_interval(hours => $2)`,
    [ctx.now(), PENDING_UPLOAD_HOURS],
  );
  await deleteRevisions(ctx, stale);
}
