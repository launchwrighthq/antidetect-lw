// Resolves the Actor of a request from Authorization: Bearer <session token>
// (spec 2.4). A session slides to 30 days on each use. A disabled user, a
// revoked machine or an expired session answers 401 unauthorized.
import type { FastifyRequest } from "fastify";
import { capSubject, TEAM_SESSION_DAYS, type GroupLevel, type TeamRole } from "@antidetect/contracts";
import type { ServerContext } from "../context.ts";
import type { Queryable } from "../db/pool.ts";
import { TeamHttpError } from "../errors.ts";
import type { Actor } from "./actor.ts";
import { sha256Hex } from "./secrets.ts";

export const AGENT_TOKEN_HEADER = "x-team-agent-token-id";
const DAY_MS = 86_400_000;

interface SessionRow {
  userId: string;
  email: string;
  role: TeamRole;
  machineId: string;
  approvedAt: Date | null;
}

function unauthorized(message: string): TeamHttpError {
  return new TeamHttpError(401, "unauthorized", message);
}

export function bearerToken(request: FastifyRequest): string | null {
  const header = request.headers.authorization;
  if (typeof header !== "string") return null;
  const match = /^Bearer\s+(\S+)$/i.exec(header);
  return match ? match[1]! : null;
}

export function sessionExpiry(now: Date): Date {
  return new Date(now.getTime() + TEAM_SESSION_DAYS * DAY_MS);
}

export async function loadGrants(q: Queryable, userId: string): Promise<Record<string, GroupLevel>> {
  const rows = await q.query<{ groupId: string; level: GroupLevel }>(
    `SELECT group_id AS "groupId", level FROM group_grants WHERE user_id = $1`,
    [userId],
  );
  return Object.fromEntries(rows.map((row) => [row.groupId, row.level]));
}

async function findSession(ctx: ServerContext, token: string): Promise<SessionRow | null> {
  const now = ctx.now();
  const [row] = await ctx.db.query<SessionRow>(
    `UPDATE sessions s SET last_used_at = $2, expires_at = $3
     FROM users u, machines m
     WHERE s.token_sha256 = $1 AND s.expires_at > $2
       AND u.id = s.user_id AND u.disabled_at IS NULL
       AND m.id = s.machine_id AND m.revoked_at IS NULL
     RETURNING u.id AS "userId", u.email, u.role, m.id AS "machineId", m.approved_at AS "approvedAt"`,
    [sha256Hex(token), now, sessionExpiry(now)],
  );
  if (!row) return null;
  await ctx.db.query("UPDATE machines SET last_seen_at = $2 WHERE id = $1", [row.machineId, now]);
  return row;
}

async function applyAgentToken(ctx: ServerContext, actor: Actor, tokenId: string): Promise<Actor> {
  const now = ctx.now();
  const [token] = await ctx.db.query<{ roleCap: TeamRole; groupIds: string[] }>(
    `UPDATE agent_tokens SET last_used_at = $3
     WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL AND expires_at > $3
     RETURNING role_cap AS "roleCap", group_ids AS "groupIds"`,
    [tokenId, actor.userId, now],
  );
  if (!token) throw unauthorized(`agent token ${tokenId} is not a live token of this user`);
  return { ...actor, tokenId, subject: capSubject(actor.subject, token) };
}

export async function requireActor(ctx: ServerContext, request: FastifyRequest): Promise<Actor> {
  const token = bearerToken(request);
  if (!token) throw unauthorized("sign in first: no session token");
  const session = await findSession(ctx, token);
  if (!session) throw unauthorized("the session ended; sign in again");
  const actor: Actor = {
    userId: session.userId,
    email: session.email,
    role: session.role,
    machineId: session.machineId,
    machineApproved: session.approvedAt !== null,
    tokenId: null,
    subject: { role: session.role, grants: await loadGrants(ctx.db, session.userId) },
  };
  const tokenHeader = request.headers[AGENT_TOKEN_HEADER];
  if (typeof tokenHeader === "string" && tokenHeader !== "") return applyAgentToken(ctx, actor, tokenHeader);
  return actor;
}
