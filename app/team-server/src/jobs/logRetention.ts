import { TEAM_EVENT_RETENTION_DAYS } from "@antidetect/contracts";
import type { ServerContext } from "../context.ts";

// The only delete of the activity log (spec 2.11, Q3). Age counts from
// received_at, the server clock, so a core clock cannot shorten it.
export async function expireEvents(ctx: ServerContext): Promise<void> {
  await ctx.db.query(
    `DELETE FROM activity_events WHERE received_at < $1::timestamptz - make_interval(days => $2)`,
    [ctx.now(), TEAM_EVENT_RETENTION_DAYS],
  );
}
