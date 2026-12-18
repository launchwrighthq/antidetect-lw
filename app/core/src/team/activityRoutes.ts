// GET /api/activity and GET /api/activity.csv (team-sharing spec 2.3, 2.11).
// Both read the server log with the user's session, so a core away from the
// server answers 409 team_offline.

import type { FastifyInstance } from "fastify";
import { isActivityAction, type ListEventsQuery, type TeamState } from "@antidetect/contracts";
import { HttpError, badRequest } from "../errors.ts";
import type { ActivityQuery } from "./activityQuery.ts";
import type { TeamAccount } from "./teamAccount.ts";

export interface ActivityRouteDeps {
  query: ActivityQuery;
  account: Pick<TeamAccount, "status">;
}

// pending_approval reads the log too: the server answers, only names stay sealed.
const READABLE_STATES: readonly TeamState[] = ["online", "pending_approval"];
const TEXT_FILTERS = ["profile", "user", "machine", "cursor"] as const;

export function registerActivityRoutes(app: FastifyInstance, deps: ActivityRouteDeps): void {
  app.get("/api/activity", (request) => {
    requireServer(deps.account);
    return deps.query.list(parseFilters(request.query), request.teamActor);
  });
  app.get("/api/activity.csv", async (request, reply) => {
    requireServer(deps.account);
    const csv = await deps.query.csv(parseFilters(request.query), request.teamActor);
    return reply
      .header("content-type", "text/csv; charset=utf-8")
      .header("content-disposition", 'attachment; filename="activity.csv"')
      .send(csv);
  });
}

function requireServer(account: Pick<TeamAccount, "status">): void {
  const { state } = account.status();
  if (!READABLE_STATES.includes(state)) {
    throw new HttpError(409, `the activity log needs the team server; the team state is ${state}`, { code: "team_offline" });
  }
}

export function parseFilters(raw: unknown): ListEventsQuery {
  const input = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  const filters: ListEventsQuery = {};
  for (const key of TEXT_FILTERS) {
    const value = input[key];
    if (typeof value === "string" && value !== "") filters[key] = value;
  }
  const action = input.action;
  if (action !== undefined && action !== "") {
    if (!isActivityAction(action)) throw badRequest(`action ${String(action)} is not an activity action of spec 2.11`);
    filters.action = action;
  }
  for (const key of ["from", "to"] as const) {
    const value = input[key];
    if (value === undefined || value === "") continue;
    if (typeof value !== "string" || Number.isNaN(Date.parse(value))) {
      throw badRequest(`${key} ${String(value)} is not an ISO 8601 time`);
    }
    filters[key] = new Date(value).toISOString();
  }
  return filters;
}
