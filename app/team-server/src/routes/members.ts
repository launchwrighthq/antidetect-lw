// Members (spec 2.5): list, role change, disable, remove and the ownership
// transfer. Owner and admin manage members; an admin never manages the owner.
import type { FastifyInstance } from "fastify";
import type { TeamMember, UpdateMemberRequest } from "@antidetect/contracts";
import type { ServerContext } from "../context.ts";
import { badRequest } from "../errors.ts";
import { authorize } from "../auth/authorize.ts";
import { requireActor } from "../auth/requestAuth.ts";
import { changeRole, getMember, listMembers, removeMember, setDisabled, transferOwnership } from "../auth/memberService.ts";
import { roleSchema, uuidParams } from "./schemas.ts";

const patchBody = {
  type: "object",
  minProperties: 1,
  properties: { role: roleSchema, disabled: { type: "boolean" } },
} as const;

const transferBody = {
  type: "object",
  required: ["userId"],
  properties: { userId: { type: "string", format: "uuid" } },
} as const;

const OWNER_BY_TRANSFER = "the owner role moves only with POST /v1/owner/transfer";

export function registerMemberRoutes(app: FastifyInstance, ctx: ServerContext): void {
  app.get("/v1/members", async (request): Promise<TeamMember[]> => {
    await requireActor(ctx, request);
    return listMembers(ctx.db);
  });

  app.patch<{ Params: { id: string }; Body: UpdateMemberRequest }>(
    "/v1/members/:id",
    { schema: { params: uuidParams, body: patchBody } },
    async (request): Promise<TeamMember> => {
      const actor = await requireActor(ctx, request);
      const target = await getMember(ctx.db, request.params.id);
      authorize(actor, "team.manage_members", { targetRole: target.role });
      const { role, disabled } = request.body;
      if (role !== undefined) authorize(actor, "team.manage_members", { targetRole: role });
      if (target.role === "owner" || role === "owner") {
        if (role !== undefined && role !== target.role) throw badRequest(OWNER_BY_TRANSFER);
        if (disabled === true) throw badRequest("the owner cannot be disabled; transfer ownership first");
      }
      await ctx.db.tx(async (q) => {
        if (role !== undefined && role !== target.role) await changeRole(q, target.id, role);
        if (disabled !== undefined) await setDisabled(q, target.id, disabled, ctx.now());
      });
      return getMember(ctx.db, target.id);
    },
  );

  app.delete<{ Params: { id: string } }>("/v1/members/:id", { schema: { params: uuidParams } }, async (request, reply) => {
    const actor = await requireActor(ctx, request);
    const target = await getMember(ctx.db, request.params.id);
    authorize(actor, "team.manage_members", { targetRole: target.role });
    if (target.role === "owner") throw badRequest("the owner cannot be removed; transfer ownership first");
    await ctx.db.tx((q) => removeMember(q, target.id, ctx.now()));
    return reply.status(204).send();
  });

  app.post<{ Body: { userId: string } }>("/v1/owner/transfer", { schema: { body: transferBody } }, async (request) => {
    const actor = await requireActor(ctx, request);
    authorize(actor, "team.transfer_owner");
    const target = await getMember(ctx.db, request.body.userId);
    if (target.id === actor.userId) throw badRequest("you already own the team");
    if (target.disabledAt) throw badRequest("transfer ownership to an active user");
    await ctx.db.tx((q) => transferOwnership(q, actor.userId, target.id));
    return getMember(ctx.db, target.id);
  });
}
