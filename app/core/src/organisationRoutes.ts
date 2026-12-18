// The routes of profile organisation (organisation spec 2.3 to 2.7): tags,
// statuses, the profile query and its facets, and the trash. Each route parses
// its input and calls CoreApi. The store checks names, colors and limits.

import type { FastifyInstance } from "fastify";
import type { CoreApi } from "./coreApi.ts";
import { unprocessable } from "./errors.ts";
import { parseProfileQuery } from "./profileQuery.ts";

interface NameColor {
  name?: string;
  color?: string;
}

function paramsId(request: { params: unknown }): string {
  return (request.params as { id: string }).id;
}

function nameColorBody(body: unknown, what: string): NameColor {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw unprocessable(`the ${what} body is not an object; send { name, color }`, { code: `invalid_${what}` });
  }
  const { name, color } = body as Record<string, unknown>;
  for (const [field, value] of [["name", name], ["color", color]] as const) {
    if (value !== undefined && typeof value !== "string") {
      throw unprocessable(`the ${what} ${field} is not a string`, { code: `invalid_${what}` });
    }
  }
  return { name: name as string | undefined, color: color as string | undefined };
}

function requiredName(body: NameColor, what: string): string {
  if (body.name === undefined) throw unprocessable(`a ${what} needs a name`, { code: `invalid_${what}` });
  return body.name;
}

function orderBody(body: unknown): string[] {
  const ids = (body as { ids?: unknown } | null)?.ids;
  if (!Array.isArray(ids) || !ids.every((id) => typeof id === "string")) {
    throw unprocessable('the order body is not { "ids": [status ids] }', { code: "order_mismatch" });
  }
  return ids;
}

function permanentFlag(query: unknown): boolean {
  const value = (query as { permanent?: unknown } | null)?.permanent;
  if (value === undefined || value === "false") return false;
  if (value === "true") return true;
  throw unprocessable(`query parameter permanent=${JSON.stringify(value)} is not true or false`, {
    code: "invalid_query",
    fields: { parameter: "permanent" },
  });
}

function registerTagRoutes(app: FastifyInstance, api: CoreApi): void {
  app.get("/api/tags", () => api.listTags());
  app.post("/api/tags", async (request, reply) => {
    const body = nameColorBody(request.body, "tag");
    reply.code(201);
    return api.createTag({ name: requiredName(body, "tag"), color: body.color });
  });
  app.patch("/api/tags/:id", (request) => api.updateTag(paramsId(request), nameColorBody(request.body, "tag")));
  app.delete("/api/tags/:id", async (request, reply) => {
    await api.removeTag(paramsId(request));
    reply.code(204).send();
  });
}

function registerStatusRoutes(app: FastifyInstance, api: CoreApi): void {
  app.get("/api/statuses", () => api.listStatuses());
  app.post("/api/statuses", async (request, reply) => {
    const body = nameColorBody(request.body, "status");
    if (body.color === undefined) throw unprocessable("a status needs a color", { code: "invalid_status" });
    reply.code(201);
    return api.createStatus({ name: requiredName(body, "status"), color: body.color });
  });
  app.put("/api/statuses/order", (request) => api.reorderStatuses(orderBody(request.body)));
  app.patch("/api/statuses/:id", (request) =>
    api.updateStatus(paramsId(request), nameColorBody(request.body, "status")),
  );
  app.delete("/api/statuses/:id", async (request, reply) => {
    const replaceWith = (request.query as { replaceWith?: unknown }).replaceWith;
    if (replaceWith !== undefined && (typeof replaceWith !== "string" || replaceWith === "")) {
      throw unprocessable("replaceWith names one status id", { code: "invalid_query", fields: { parameter: "replaceWith" } });
    }
    await api.removeStatus(paramsId(request), replaceWith);
    reply.code(204).send();
  });
}

function registerTrashRoutes(app: FastifyInstance, api: CoreApi): void {
  app.delete("/api/profiles/:id", async (request, reply) => {
    await api.deleteProfile(paramsId(request), permanentFlag(request.query));
    reply.code(204).send();
  });
  app.post("/api/profiles/:id/restore", (request) => api.restoreProfile(paramsId(request)));
  app.get("/api/trash", () => api.listTrash());
  app.delete("/api/trash", () => api.emptyTrash());
}

export function registerOrganisationRoutes(app: FastifyInstance, api: CoreApi): void {
  app.get("/api/profiles", (request) =>
    api.listProfiles(parseProfileQuery(request.query as Record<string, unknown>)),
  );
  app.get("/api/profiles/facets", () => api.profileFacets());
  registerTagRoutes(app, api);
  registerStatusRoutes(app, api);
  registerTrashRoutes(app, api);
}
