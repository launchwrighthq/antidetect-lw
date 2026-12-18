// Agent token checks on the local core (team-sharing spec 2.4 steps 5 and 6).
// The server answers POST /v1/tokens/introspect; the core keeps the answer for
// 10 minutes, and for 24 hours while the server does not answer (spec 2.10).
// The cache is keyed by the sha256 of the token, so no token text stays in
// memory. It is a per-process cache that a restart rebuilds.

import { createHash } from "node:crypto";
import {
  TEAM_TOKEN_CACHE_MINUTES,
  TEAM_TOKEN_OFFLINE_CACHE_HOURS,
  type IntrospectResponse,
  type TokenCap,
} from "@antidetect/contracts";
import { TeamUnreachableError, type TeamHttp } from "./teamHttp.ts";

export const AGENT_TOKEN_PREFIX = "avp_";

export interface TokenInfo {
  tokenId: string;
  name: string;
  userId: string;
  cap: TokenCap;
  expiresAt: string;
}

export interface AgentTokens {
  // null: the token is unknown, revoked or expired.
  introspect(token: string): Promise<TokenInfo | null>;
}

interface CacheEntry {
  info: TokenInfo | null;
  checkedAt: number;
}

export function createAgentTokens(deps: { http: Pick<TeamHttp, "request">; now?: () => Date }): AgentTokens {
  const now = deps.now ?? (() => new Date());
  const cache = new Map<string, CacheEntry>();
  const freshMs = TEAM_TOKEN_CACHE_MINUTES * 60_000;
  const offlineMs = TEAM_TOKEN_OFFLINE_CACHE_HOURS * 3_600_000;

  function live(info: TokenInfo | null, at: number): TokenInfo | null {
    if (!info) return null;
    return Date.parse(info.expiresAt) > at ? info : null;
  }

  return {
    async introspect(token) {
      if (!token.startsWith(AGENT_TOKEN_PREFIX)) return null;
      const digest = createHash("sha256").update(token).digest("hex");
      const at = now().getTime();
      const cached = cache.get(digest);
      if (cached && at - cached.checkedAt < freshMs) return live(cached.info, at);
      let answer: IntrospectResponse;
      try {
        answer = await deps.http.request<IntrospectResponse>("POST", "/v1/tokens/introspect", { token });
      } catch (error) {
        if (error instanceof TeamUnreachableError && cached && at - cached.checkedAt < offlineMs) return live(cached.info, at);
        throw error;
      }
      const info = toInfo(answer);
      cache.set(digest, { info, checkedAt: at });
      return live(info, at);
    },
  };
}

function toInfo(answer: IntrospectResponse): TokenInfo | null {
  if (!answer.active) return null;
  if (!answer.tokenId || !answer.userId || !answer.roleCap || !answer.expiresAt) {
    throw new Error("the team server answered an active token introspection without tokenId, userId, roleCap or expiresAt");
  }
  return {
    tokenId: answer.tokenId,
    name: answer.name ?? answer.tokenId,
    userId: answer.userId,
    cap: { roleCap: answer.roleCap, groupIds: answer.groupIds ?? [] },
    expiresAt: answer.expiresAt,
  };
}
