import { TEAM_PURGE_DAYS } from "@antidetect/contracts";
import type { ServerContext } from "../context.ts";
import { deleteRevisions, type RevisionRef } from "./revisionObjects.ts";

// Removes profiles deleted more than TEAM_PURGE_DAYS ago, with every revision
// and object. Their activity events stay until log retention.
export async function purgeProfiles(ctx: ServerContext): Promise<void> {
  const gone = await ctx.db.query<{ id: string }>(
    `SELECT id FROM profiles WHERE deleted_at < $1::timestamptz - make_interval(days => $2)`,
    [ctx.now(), TEAM_PURGE_DAYS],
  );
  if (gone.length === 0) return;
  const ids = gone.map((row) => row.id);
  const revisions = await ctx.db.query<RevisionRef>(
    "SELECT profile_id, rev, object_key FROM profile_revisions WHERE profile_id = ANY($1::text[])",
    [ids],
  );
  await deleteRevisions(ctx, revisions);
  await ctx.db.query("DELETE FROM profiles WHERE id = ANY($1::text[]) AND deleted_at IS NOT NULL", [ids]);
}
