// POST and GET /v1/events (spec 2.11). No route updates or deletes an event.
// A member or viewer posts and reads only events of their granted groups.
import type { FastifyInstance } from "fastify";
import { isActivityAction, isActivityVia, type TeamEventIn } from "@antidetect/contracts";
import type { ServerContext } from "../context.ts";
import type { Actor } from "../auth/actor.ts";
import { requireActor } from "../auth/requestAuth.ts";
import { authorize } from "../auth/authorize.ts";
import { badRequest } from "../errors.ts";
import { asFields, type Fields } from "../profiles/bodyFields.ts";
import { readableGroups } from "../profiles/groupScope.ts";
import { insertCoreEvents } from "./eventStore.ts";
import { decodeCursor, listEvents } from "./eventQuery.ts";

export const EVENT_BATCH_MAX = 500;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function optionalText(fields: Fields, name: string, index: number): string | null {
  const value = fields[name] ?? null;
  if (value !== null && typeof value !== "string") throw badRequest(`events[${index}].${name} must be a string or null`);
  return value;
}

function readEvent(value: unknown, index: number): TeamEventIn {
  const event = asFields(value, `events[${index}]`);
  const { id, at, via, action, detail } = event;
  if (typeof id !== "string" || !UUID.test(id)) throw badRequest(`events[${index}].id must be a UUID`);
  if (typeof at !== "string" || Number.isNaN(Date.parse(at))) throw badRequest(`events[${index}].at must be ISO 8601`);
  if (!isActivityVia(via)) throw badRequest(`events[${index}].via is not a known via`);
  if (!isActivityAction(action)) throw badRequest(`events[${index}].action is not a known action`);
  return {
    id,
    at,
    via,
    action,
    actorTokenId: optionalText(event, "actorTokenId", index),
    profileId: optionalText(event, "profileId", index),
    groupId: optionalText(event, "groupId", index),
    nameCt: optionalText(event, "nameCt", index),
    detail: detail === undefined ? {} : asFields(detail, `events[${index}].detail`),
  };
}

function readBatch(value: unknown, actor: Actor): TeamEventIn[] {
  const list = asFields(value, "body").events;
  if (!Array.isArray(list) || list.length === 0 || list.length > EVENT_BATCH_MAX) {
    throw badRequest(`events must hold 1 to ${EVENT_BATCH_MAX} events`);
  }
  const events = list.map(readEvent);
  for (const event of events) {
    if (event.groupId !== null) authorize(actor, "activity.read", { groupId: event.groupId });
  }
  return events;
}

function optionalQuery(query: Fields, name: string): string | undefined {
  const value = query[name];
  if (value === undefined || value === "") return undefined;
  if (typeof value !== "string") throw badRequest(`${name} must be given once`);
  return value;
}

function optionalTime(query: Fields, name: string): string | undefined {
  const value = optionalQuery(query, name);
  if (value !== undefined && Number.isNaN(Date.parse(value))) throw badRequest(`${name} must be ISO 8601`);
  return value;
}

export function registerEventRoutes(app: FastifyInstance, ctx: ServerContext): void {
  app.post("/v1/events", async (request) => {
    const actor = await requireActor(ctx, request);
    const events = readBatch(request.body, actor);
    const accepted = await insertCoreEvents(ctx.db, { actorUserId: actor.userId, machineId: actor.machineId }, events, ctx.now());
    return { accepted, duplicates: events.length - accepted };
  });

  app.get("/v1/events", async (request) => {
    const actor = await requireActor(ctx, request);
    const query = asFields(request.query ?? {}, "query");
    const action = optionalQuery(query, "action");
    if (action !== undefined && !isActivityAction(action)) throw badRequest("action is not a known action");
    const cursorText = optionalQuery(query, "cursor");
    const cursor = cursorText === undefined ? null : decodeCursor(cursorText);
    if (cursorText !== undefined && cursor === null) throw badRequest("cursor is not a cursor of this log");
    return listEvents(ctx.db, {
      groups: readableGroups(actor.subject),
      profile: optionalQuery(query, "profile"),
      user: optionalQuery(query, "user"),
      machine: optionalQuery(query, "machine"),
      action,
      from: optionalTime(query, "from"),
      to: optionalTime(query, "to"),
      cursor,
    });
  });
}
