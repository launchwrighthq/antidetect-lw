import type { ServerContext } from "../context.ts";

export interface RevisionRef {
  profile_id: string;
  rev: number;
  object_key: string;
}

// Deletes the objects of the given revisions, then their rows.
export async function deleteRevisions(ctx: ServerContext, revisions: RevisionRef[]): Promise<number> {
  if (revisions.length === 0) return 0;
  await ctx.store.delete(revisions.map((revision) => revision.object_key));
  const deleted = await ctx.db.query<{ rev: number }>(
    `DELETE FROM profile_revisions r
     USING unnest($1::text[], $2::int[]) AS gone(profile_id, rev)
     WHERE r.profile_id = gone.profile_id AND r.rev = gone.rev
     RETURNING r.rev`,
    [revisions.map((revision) => revision.profile_id), revisions.map((revision) => revision.rev)],
  );
  return deleted.length;
}
