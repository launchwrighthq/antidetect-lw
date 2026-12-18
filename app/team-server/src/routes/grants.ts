// PUT /v1/members/:id/grants (spec 2.5): replaces the group grants of one
// user. A lost group drops the user's wraps of it and marks it rotation_due;
// a new group shows up in /v1/keys/pending for an admin core.
import type { FastifyInstance } from "fastify";
import type { SetGrantsRequest, TeamMember } from "@antidetect/contracts";
import type { ServerContext } from "../context.ts";
import { badRequest } from "../errors.ts";
import { authorize } from "../auth/authorize.ts";
import { requireActor } from "../auth/requestAuth.ts";
import { getMember, replaceGrants } from "../auth/memberService.ts";
import { idSchema, levelSchema, uuidParams } from "./schemas.ts";

const body = {
  type: "object",
  required: ["grants"],
  properties: {
    grants: {
      type: "array",
      maxItems: 1000,
      items: { type: "object", required: ["groupId", "level"], properties: { groupId: idSchema, level: levelSchema } },
    },
  },
} as const;

export function registerGrantRoutes(app: FastifyInstance, ctx: ServerContext): void {
  app.put<{ Params: { id: string }; Body: SetGrantsRequest }>(
    "/v1/members/:id/grants",
    { schema: { params: uuidParams, body } },
    async (request): Promise<TeamMember> => {
      const actor = await requireActor(ctx, request);
      const target = await getMember(ctx.db, request.params.id);
      authorize(actor, "team.manage_members", { targetRole: target.role });
      const groupIds = request.body.grants.map((grant) => grant.groupId);
      if (new Set(groupIds).size !== groupIds.length) throw badRequest("a group appears twice in grants");
      const known = await ctx.db.query<{ id: string }>("SELECT id FROM groups WHERE id = ANY($1)", [groupIds]);
      const missing = groupIds.filter((id) => !known.some((row) => row.id === id));
      if (missing.length > 0) throw badRequest(`unknown groups: ${missing.join(", ")}`);
      await ctx.db.tx((q) => replaceGrants(q, target.id, request.body.grants));
      return getMember(ctx.db, target.id);
    },
  );
}
