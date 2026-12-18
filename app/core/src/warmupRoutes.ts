// The warm-up routes of profile-warmup spec 2.14. Each route parses its
// params and calls CoreApi; the error handler of httpApi.ts writes the
// { message, code, ...fields } body of a refusal.

import type { FastifyInstance } from "fastify";
import type { CoreApi } from "./coreApi.ts";
import { unprocessable } from "./errors.ts";

export interface WarmupEventsQuery {
  profileId?: string;
  after?: string;
  limit?: number;
}

function paramsId(request: { params: unknown }): string {
  return (request.params as { id: string }).id;
}

// The body of pause, resume and stop: none, {} or { profileId }.
function profileScope(body: unknown): string | undefined {
  if (body === undefined || body === null) return undefined;
  if (typeof body !== "object" || Array.isArray(body)) {
    throw unprocessable("the body is not an object; send {} or {\"profileId\": \"<id>\"}", { code: "invalid_body" });
  }
  const profileId: unknown = (body as { profileId?: unknown }).profileId;
  if (profileId === undefined) return undefined;
  if (typeof profileId !== "string" || profileId === "") {
    throw unprocessable("profileId must be a non-empty string", { code: "invalid_body", fields: { field: "profileId" } });
  }
  return profileId;
}

// The event store checks the range of limit and the shape of after.
function eventsQuery(query: unknown): WarmupEventsQuery {
  const raw = (query ?? {}) as Record<string, string | undefined>;
  const parsed: WarmupEventsQuery = {};
  if (raw.profileId) parsed.profileId = raw.profileId;
  if (raw.after) parsed.after = raw.after;
  if (raw.limit !== undefined) parsed.limit = Number(raw.limit);
  return parsed;
}

export function registerWarmupRoutes(app: FastifyInstance, api: CoreApi): void {
  app.get("/api/warmup/site-lists", () => api.listWarmupSiteLists());
  app.get("/api/warmup/site-lists/:id", (request) => api.getWarmupSiteList(paramsId(request)));
  app.post("/api/warmup/site-lists", async (request, reply) => {
    const list = await api.createWarmupSiteList(request.body);
    reply.code(201);
    return list;
  });
  app.put("/api/warmup/site-lists/:id", (request) => api.updateWarmupSiteList(paramsId(request), request.body));
  app.delete("/api/warmup/site-lists/:id", async (request, reply) => {
    await api.deleteWarmupSiteList(paramsId(request));
    reply.code(204).send();
  });

  app.post("/api/warmup/check", (request) => api.checkWarmup(request.body));
  app.post("/api/warmup/plans", async (request, reply) => {
    const plan = await api.createWarmupPlan(request.body);
    reply.code(201);
    return plan;
  });
  app.get("/api/warmup/plans", () => api.listWarmupPlans());
  app.get("/api/warmup/plans/:id", (request) => api.getWarmupPlan(paramsId(request)));
  app.post("/api/warmup/plans/:id/pause", (request) => api.pauseWarmupPlan(paramsId(request), profileScope(request.body)));
  app.post("/api/warmup/plans/:id/resume", (request) => api.resumeWarmupPlan(paramsId(request), profileScope(request.body)));
  app.post("/api/warmup/plans/:id/stop", (request) => api.stopWarmupPlan(paramsId(request), profileScope(request.body)));
  app.get("/api/warmup/plans/:id/events", (request) => api.listWarmupEvents(paramsId(request), eventsQuery(request.query)));
  app.get("/api/warmup/events/:id/screenshot", async (request, reply) => {
    const png = api.warmupScreenshot(paramsId(request));
    reply.type("image/png");
    return png;
  });
}
