// POST /v1/invites (spec 2.4 step 2): a one-time code for a role, valid for
// 7 days. The database keeps the sha256 of the code; the code shows once.
import type { FastifyInstance } from "fastify";
import { TEAM_INVITE_DAYS, type CreateInviteRequest, type CreateInviteResponse } from "@antidetect/contracts";
import type { ServerContext } from "../context.ts";
import { badRequest } from "../errors.ts";
import { authorize } from "../auth/authorize.ts";
import { requireActor } from "../auth/requestAuth.ts";
import { newSecret, sha256Hex } from "../auth/secrets.ts";
import { roleSchema } from "./schemas.ts";

const DAY_MS = 86_400_000;
const body = { type: "object", required: ["role"], properties: { role: roleSchema } } as const;

export function registerInviteRoutes(app: FastifyInstance, ctx: ServerContext): void {
  app.post<{ Body: CreateInviteRequest }>("/v1/invites", { schema: { body } }, async (request, reply): Promise<CreateInviteResponse> => {
    const actor = await requireActor(ctx, request);
    authorize(actor, "team.manage_members", { targetRole: request.body.role });
    if (request.body.role === "owner") throw badRequest("an invite cannot make an owner; transfer ownership instead");
    const code = newSecret(18);
    const now = ctx.now();
    const expiresAt = new Date(now.getTime() + TEAM_INVITE_DAYS * DAY_MS);
    await ctx.db.query(
      `INSERT INTO invites (code_sha256, role, created_by, created_at, expires_at) VALUES ($1, $2, $3, $4, $5)`,
      [sha256Hex(code), request.body.role, actor.userId, now, expiresAt],
    );
    void reply.status(201);
    return { code, expiresAt: expiresAt.toISOString() };
  });
}
