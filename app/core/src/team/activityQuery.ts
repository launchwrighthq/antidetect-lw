// Reads the team activity log for the UI (team-sharing spec 2.11, R304, R305).
// The server scopes the events to the caller's groups; the core passes its
// answer through, opens each nameCt with the group key, and narrows an agent
// token to its groups. It never widens the server answer.

import {
  TEAM_EVENT_SKEW_SECONDS,
  type ActivityEventView,
  type ListEventsQuery,
  type TeamEventOut,
  type TeamRole,
} from "@antidetect/contracts";
import { HttpError } from "../errors.ts";
import { ACTOR_TOKEN_NAME_FIELD } from "./activityLog.ts";
import { TeamDecryptError, decryptName } from "./teamCrypto.ts";
import { createTeamEventClient } from "./teamEventClient.ts";
import type { TeamAccount } from "./teamAccount.ts";
import type { TeamActor } from "./teamAuth.ts";
import type { TeamHttp } from "./teamHttp.ts";
import type { TeamKeyring } from "./teamKeyring.ts";

export interface ActivityPage {
  events: ActivityEventView[];
  cursor: string | null;
}

// actor is the request actor of teamAuth; null or absent reads as the signed-in user.
export interface ActivityQuery {
  list(filters: ListEventsQuery, actor?: TeamActor | null): Promise<ActivityPage>;
  // Owner and admin only; 403 forbidden_role otherwise.
  csv(filters: ListEventsQuery, actor?: TeamActor | null): Promise<string>;
}

export interface ActivityQueryDeps {
  http: Pick<TeamHttp, "request">;
  keyring: Pick<TeamKeyring, "keysOf">;
  account: Pick<TeamAccount, "subject">;
}

// A CSV export reads at most this many server pages, so a broken cursor cannot loop.
const CSV_MAX_PAGES = 1000;
const CSV_ROLES: readonly TeamRole[] = ["owner", "admin"];
const CSV_COLUMNS = ["at", "receivedAt", "user", "token", "via", "machine", "action", "profileId", "profile", "groupId", "detail"];

export function createActivityQuery(deps: ActivityQueryDeps): ActivityQuery {
  const events = createTeamEventClient(deps.http);

  async function list(filters: ListEventsQuery, actor?: TeamActor | null): Promise<ActivityPage> {
    const page = await events.list(filters, actor?.tokenId ?? undefined);
    const scope = actor?.subject?.groupScope;
    const visible = scope === undefined ? page.events : page.events.filter((event) => event.groupId !== null && scope.includes(event.groupId));
    return { events: visible.map((event) => toView(event, deps.keyring)), cursor: page.cursor };
  }

  async function csv(filters: ListEventsQuery, actor?: TeamActor | null): Promise<string> {
    const role = (actor ? actor.subject?.role : deps.account.subject()?.role) ?? null;
    if (role === null || !CSV_ROLES.includes(role)) {
      throw new HttpError(403, `the activity CSV is for an owner or admin; this user is ${role ?? "signed out"}`, {
        code: "forbidden_role",
        fields: { action: "activity.export", role },
      });
    }
    const lines = [CSV_COLUMNS.join(",")];
    let cursor: string | undefined = filters.cursor;
    for (let pages = 0; pages < CSV_MAX_PAGES; pages += 1) {
      const page = await list({ ...filters, ...(cursor === undefined ? {} : { cursor }) }, actor);
      for (const event of page.events) lines.push(csvRow(event));
      if (page.cursor === null || page.events.length === 0) return `${lines.join("\r\n")}\r\n`;
      cursor = page.cursor;
    }
    throw new Error(`the activity log gave more than ${CSV_MAX_PAGES} pages; narrow the filters`);
  }

  return { list, csv };
}

function toView(event: TeamEventOut, keyring: ActivityQueryDeps["keyring"]): ActivityEventView {
  const { [ACTOR_TOKEN_NAME_FIELD]: tokenName, ...detail } = event.detail;
  const skewMs = Date.parse(event.receivedAt) - Date.parse(event.at);
  return {
    id: event.id,
    at: event.at,
    receivedAt: Math.abs(skewMs) > TEAM_EVENT_SKEW_SECONDS * 1000 ? event.receivedAt : null,
    userId: event.actorUserId,
    user: event.actorEmail,
    tokenName: typeof tokenName === "string" ? tokenName : null,
    via: event.via,
    machineId: event.machineId,
    machineName: event.machineName,
    action: event.action,
    profileId: event.profileId,
    profileName: profileName(event, keyring),
    groupId: event.groupId,
    detail,
  };
}

// A missing key shows the profile id. After a rotation the name may sit under
// an older key version, so each version the keyring holds is tried, newest first.
function profileName(event: TeamEventOut, keyring: ActivityQueryDeps["keyring"]): string | null {
  if (event.nameCt === null || event.groupId === null) return event.profileId;
  for (const { key } of keyring.keysOf(event.groupId).reverse()) {
    try {
      return decryptName(key, event.groupId, event.nameCt);
    } catch (error) {
      if (!(error instanceof TeamDecryptError)) throw error;
    }
  }
  return event.profileId;
}

function csvRow(event: ActivityEventView): string {
  const cells = [
    event.at,
    event.receivedAt ?? "",
    event.user,
    event.tokenName ?? "",
    event.via,
    event.machineName ?? "",
    event.action,
    event.profileId ?? "",
    event.profileName ?? "",
    event.groupId ?? "",
    JSON.stringify(event.detail),
  ];
  return cells.map(csvCell).join(",");
}

// A cell that starts with = + - @ or a control character runs as a formula in a
// spreadsheet (OWASP CSV injection), so it gets a leading quote mark.
export function csvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}
