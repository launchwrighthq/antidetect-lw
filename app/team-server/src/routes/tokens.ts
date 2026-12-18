// Agent tokens (spec 2.4 steps 5 and 6): avp_<id>_<secret>, the database keeps
// the sha256 of the secret. The role cap is at most the creator's role, and
// the groups are a subset of the creator's groups.
import type { FastifyInstance } from "fastify";
import {
  effectiveGroupLevel,
  minRole,
  type AgentTokenRecord,
  type CreateTokenRequest,
  type CreateTokenResponse,
  type IntrospectRequest,
  type IntrospectResponse,
  type TeamRole,
} from "@antidetect/contracts";
import { randomBytes } from "node:crypto";
import type { ServerContext } from "../context.ts";
import { notFound } from "../errors.ts";
import type { Actor } from "../auth/actor.ts";
import { authorize, forbidden } from "../auth/authorize.ts";
import { requireActor } from "../auth/requestAuth.ts";
import { newSecret, safeEqual, sha256Hex } from "../auth/secrets.ts";
import { idParams, idSchema, roleSchema } from "./schemas.ts";

const DAY_MS = 86_400_000;
const TOKEN_FORMAT = /^avp_([0-9a-f]{16})_([A-Za-z0-9_-]{20,})$/;

const createBody = {
  type: "object",
  required: ["name", "roleCap", "groupIds", "expiresInDays"],
  properties: {
    name: { type: "string", minLength: 1, maxLength: 80 },
    roleCap: roleSchema,
    groupIds: { type: "array", maxItems: 1000, items: idSchema },
    expiresInDays: { type: "integer", minimum: 1, maximum: 365 },
  },
} as const;
const introspectBody = { type: "object", required: ["token"], properties: { token: { type: "string", maxLength: 512 } } } as const;

interface TokenRow {
  id: string;
  name: string;
  roleCap: TeamRole;
  groupIds: string[];
  expiresAt: Date;
  revokedAt: Date | null;
  lastUsedAt: Date | null;
}

const TOKEN_COLUMNS = `t.id, t.name, t.role_cap AS "roleCap", t.group_ids AS "groupIds", t.expires_at AS "expiresAt",
  t.revoked_at AS "revokedAt", t.last_used_at AS "lastUsedAt"`;

function toRecord(row: TokenRow): AgentTokenRecord {
  return {
    ...row,
    expiresAt: row.expiresAt.toISOString(),
    revokedAt: row.revokedAt?.toISOString() ?? null,
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
  };
}

function checkCap(actor: Actor, body: CreateTokenRequest): void {
  if (minRole(actor.subject.role, body.roleCap) !== body.roleCap) {
    throw forbidden(actor, "token.create", `a token role is at most ${actor.subject.role}`);
  }
  const outside = body.groupIds.filter((id) => effectiveGroupLevel(actor.subject, id) === null);
  if (outside.length > 0) throw forbidden(actor, "token.create", `groups outside your groups: ${outside.join(", ")}`);
}

async function introspect(ctx: ServerContext, actor: Actor, token: string): Promise<IntrospectResponse> {
  const match = TOKEN_FORMAT.exec(token);
  if (!match) return { active: false };
  const now = ctx.now();
  const [row] = await ctx.db.query<TokenRow & { userId: string; tokenSha256: string }>(
    `SELECT ${TOKEN_COLUMNS}, t.user_id AS "userId", t.token_sha256 AS "tokenSha256"
     FROM agent_tokens t JOIN users u ON u.id = t.user_id
     WHERE t.id = $1 AND t.revoked_at IS NULL AND t.expires_at > $2 AND u.disabled_at IS NULL`,
    [match[1], now],
  );
  if (!row || !safeEqual(row.tokenSha256, sha256Hex(match[2]!)) || row.userId !== actor.userId) return { active: false };
  await ctx.db.query("UPDATE agent_tokens SET last_used_at = $2 WHERE id = $1", [row.id, now]);
  return {
    active: true,
    tokenId: row.id,
    name: row.name,
    userId: row.userId,
    roleCap: row.roleCap,
    groupIds: row.groupIds,
    expiresAt: row.expiresAt.toISOString(),
  };
}

export function registerTokenRoutes(app: FastifyInstance, ctx: ServerContext): void {
  app.get("/v1/tokens", async (request): Promise<AgentTokenRecord[]> => {
    const actor = await requireActor(ctx, request);
    const rows = await ctx.db.query<TokenRow>(
      `SELECT ${TOKEN_COLUMNS} FROM agent_tokens t WHERE t.user_id = $1 ORDER BY t.created_at`,
      [actor.userId],
    );
    return rows.map(toRecord);
  });

  app.post<{ Body: CreateTokenRequest }>("/v1/tokens", { schema: { body: createBody } }, async (request, reply): Promise<CreateTokenResponse> => {
    const actor = await requireActor(ctx, request);
    authorize(actor, "token.create");
    checkCap(actor, request.body);
    const id = randomBytes(8).toString("hex");
    const secret = newSecret(24);
    const now = ctx.now();
    const [row] = await ctx.db.query<TokenRow>(
      `INSERT INTO agent_tokens AS t (id, name, token_sha256, user_id, role_cap, group_ids, created_at, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING ${TOKEN_COLUMNS}`,
      [
        id,
        request.body.name,
        sha256Hex(secret),
        actor.userId,
        request.body.roleCap,
        [...new Set(request.body.groupIds)],
        now,
        new Date(now.getTime() + request.body.expiresInDays * DAY_MS),
      ],
    );
    void reply.status(201);
    return { token: `avp_${id}_${secret}`, record: toRecord(row!) };
  });

  app.delete<{ Params: { id: string } }>("/v1/tokens/:id", { schema: { params: idParams } }, async (request, reply) => {
    const actor = await requireActor(ctx, request);
    const [row] = await ctx.db.query<{ userId: string; role: TeamRole }>(
      `SELECT t.user_id AS "userId", u.role FROM agent_tokens t JOIN users u ON u.id = t.user_id WHERE t.id = $1`,
      [request.params.id],
    );
    if (!row) throw notFound(`token ${request.params.id}`);
    if (row.userId !== actor.userId) authorize(actor, "team.manage_members", { targetRole: row.role });
    await ctx.db.query("UPDATE agent_tokens SET revoked_at = coalesce(revoked_at, $2) WHERE id = $1", [
      request.params.id,
      ctx.now(),
    ]);
    return reply.status(204).send();
  });

  app.post<{ Body: IntrospectRequest }>("/v1/tokens/introspect", { schema: { body: introspectBody } }, async (request) => {
    const actor = await requireActor(ctx, request);
    return introspect(ctx, actor, request.body.token);
  });
}
