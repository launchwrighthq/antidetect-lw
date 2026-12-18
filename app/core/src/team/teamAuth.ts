// Who acts on a local core request (team-sharing spec 2.4 steps 6 and 7, D5).
// Bearer avp_... acts as that agent token, capped by capSubject. No token on
// loopback acts as the signed-in user. No valid token on any other address
// gets 401. A core with no team acts as today (R113): every request passes and
// teamActor is null.

import {
  canDo,
  capSubject,
  type ActivityVia,
  type GroupLevel,
  type ScopedTeamSubject,
  type TeamAction,
  type TeamActionContext,
  type TokenCap,
} from "@antidetect/contracts";
import type { McpAuthorize } from "@antidetect/mcp";
import type { FastifyReply, FastifyRequest } from "fastify";
import { HttpError } from "../errors.ts";
import { runAsActor } from "./requestActor.ts";
import type { AgentTokens, TokenInfo } from "./agentTokens.ts";
import type { TeamAccount } from "./teamAccount.ts";

export interface TeamActor {
  userId: string | null;
  tokenId: string | null;
  tokenName: string | null;
  via: ActivityVia;
  subject: ScopedTeamSubject | null;
}

declare module "fastify" {
  interface FastifyRequest {
    // null on a core with no team.
    teamActor: TeamActor | null;
  }
}

export const VIA_HEADER = "x-antidetect-via";

export interface TeamAuthDeps {
  account: Pick<TeamAccount, "isTeamActive" | "subject" | "userId">;
  tokens: AgentTokens;
}

export type ActorResolution = { actor: TeamActor | null } | { unauthorized: string };

export async function resolveActor(
  deps: TeamAuthDeps,
  authorization: string | undefined,
  remoteAddress: string,
  viaHeader: string | undefined,
): Promise<ActorResolution> {
  if (!deps.account.isTeamActive()) return { actor: null };
  if (authorization !== undefined && authorization !== "") {
    const token = /^Bearer\s+(\S+)$/i.exec(authorization)?.[1];
    const info = token ? await deps.tokens.introspect(token) : null;
    if (!info) return { unauthorized: "the agent token is unknown, revoked or expired" };
    return { actor: tokenActor(deps.account, info) };
  }
  if (!isLoopback(remoteAddress)) {
    return { unauthorized: `a request from ${remoteAddress} needs an agent token: Authorization: Bearer avp_...` };
  }
  return {
    actor: {
      userId: deps.account.userId(),
      tokenId: null,
      tokenName: null,
      via: viaHeader === "ui" ? "ui" : "local-api",
      subject: deps.account.subject(),
    },
  };
}

export function createTeamAuthHook(deps: TeamAuthDeps): (request: FastifyRequest, reply: FastifyReply) => Promise<void> {
  return async (request) => {
    const via = request.headers[VIA_HEADER];
    const resolution = await resolveActor(
      deps,
      request.headers.authorization,
      request.ip,
      typeof via === "string" ? via : undefined,
    );
    if ("unauthorized" in resolution) throw new HttpError(401, resolution.unauthorized, { code: "unauthorized" });
    request.teamActor = resolution.actor;
  };
}

// The MCP listen gate (spec 2.4 step 7): the same rule as the HTTP hook. An
// admitted request runs as its actor, logged with via "mcp" (spec 2.11).
export function createMcpAuthorize(deps: TeamAuthDeps): McpAuthorize {
  return async (authorization, remoteAddress) => {
    const resolution = await resolveActor(deps, authorization, remoteAddress, undefined);
    if ("unauthorized" in resolution) return null;
    const actor = resolution.actor === null ? null : { ...resolution.actor, via: "mcp" as const };
    return (serve) => runAsActor(actor, serve);
  };
}

// The actor of background work, such as a self-stop or a key rotation.
export function systemActor(account: Pick<TeamAccount, "subject" | "userId">): TeamActor {
  return { userId: account.userId(), tokenId: null, tokenName: null, via: "local-api", subject: account.subject() };
}

// The core check of the 2.5 table before a call to the server. A core with no
// team (actor null) allows every action, as today.
export function assertTeamCan(actor: TeamActor | null, action: TeamAction, ctx: TeamActionContext = {}): void {
  if (actor === null) return;
  if (actor.subject === null) throw new HttpError(401, "not signed in to the team", { code: "unauthorized" });
  if (canDo(actor.subject, action, ctx)) return;
  throw new HttpError(403, `the ${actor.subject.role} role may not do ${action}`, {
    code: "forbidden_role",
    fields: { action, role: actor.subject.role },
  });
}

export function isLoopback(address: string): boolean {
  return address === "::1" || address.startsWith("127.") || address.startsWith("::ffff:127.");
}

function tokenActor(account: Pick<TeamAccount, "subject" | "userId">, info: TokenInfo): TeamActor {
  const own = info.userId === account.userId() ? account.subject() : null;
  return {
    userId: info.userId,
    tokenId: info.tokenId,
    tokenName: info.name,
    via: "agent-token",
    subject: capSubject(own ?? subjectFromCap(info.cap), info.cap),
  };
}

// A token of another user of the team: this core does not know that user's
// grants, so the cap stands in for them. The server checks the real ones.
function subjectFromCap(cap: TokenCap): ScopedTeamSubject {
  const level: GroupLevel = cap.roleCap === "viewer" ? "viewer" : cap.roleCap === "member" ? "member" : "admin";
  return { role: cap.roleCap, grants: Object.fromEntries(cap.groupIds.map((groupId) => [groupId, level])) };
}
