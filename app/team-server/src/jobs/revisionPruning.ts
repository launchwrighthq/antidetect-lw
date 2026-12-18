import { TEAM_REVISIONS_KEPT } from "@antidetect/contracts";
import type { ServerContext } from "../context.ts";
import { deleteRevisions, type RevisionRef } from "./revisionObjects.ts";

// Keeps the newest TEAM_REVISIONS_KEPT committed revisions of each profile (Q4).
export async function pruneRevisions(ctx: ServerContext): Promise<void> {
  const old = await ctx.db.query<RevisionRef>(
    `SELECT profile_id, rev, object_key FROM (
       SELECT profile_id, rev, object_key,
              row_number() OVER (PARTITION BY profile_id ORDER BY rev DESC) AS newest
       FROM profile_revisions WHERE state = 'committed'
     ) ranked
     WHERE newest > $1`,
    [TEAM_REVISIONS_KEPT],
  );
  await deleteRevisions(ctx, old);
}
