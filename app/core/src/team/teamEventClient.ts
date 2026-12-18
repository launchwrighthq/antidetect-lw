// The /v1/events calls of the team server (team-sharing spec 2.11). The server
// takes a resent id as a duplicate and scopes GET to the caller's groups (R305).

import type { ListEventsQuery, ListEventsResponse, PostEventsResponse, TeamEventIn } from "@antidetect/contracts";
import type { TeamHttp } from "./teamHttp.ts";

export interface TeamEventClient {
  post(events: TeamEventIn[]): Promise<PostEventsResponse>;
  // agentTokenId lets the server scope the answer to that token's cap.
  list(query: ListEventsQuery, agentTokenId?: string): Promise<ListEventsResponse>;
}

export function createTeamEventClient(http: Pick<TeamHttp, "request">): TeamEventClient {
  return {
    post: (events) => http.request<PostEventsResponse>("POST", "/v1/events", { events }),
    list: (query, agentTokenId) =>
      http.request<ListEventsResponse>("GET", `/v1/events${queryString(query)}`, undefined, agentTokenId ? { agentTokenId } : undefined),
  };
}

function queryString(query: ListEventsQuery): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (typeof value === "string" && value !== "") params.set(key, value);
  }
  const text = params.toString();
  return text ? `?${text}` : "";
}
