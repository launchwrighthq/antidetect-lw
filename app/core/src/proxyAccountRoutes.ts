// The provider account and secret value routes (proxy screen accounts spec 2.3, 2.6,
// 2.7). A value route answers only a loopback peer under the local Host check of
// localHost.ts, only an owner or admin on a core with a team (Q1), and always with
// Cache-Control no-store.

import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { CoreApi } from "./coreApi.ts";
import { HttpError } from "./errors.ts";
import { localHostGuard } from "./localHost.ts";
import { isLoopback } from "./team/teamAuth.ts";

const VALUE_ROLES: readonly string[] = ["owner", "admin"];

function param(request: FastifyRequest, key: "id" | "name" | "provider"): string {
  return (request.params as Record<string, string>)[key]!;
}

// A network client sets any Host header, so the Host check alone cannot keep a value local (D5).
async function loopbackPeer(request: FastifyRequest): Promise<void> {
  if (isLoopback(request.ip)) return;
  throw new HttpError(403, `a secret value answers only this computer; the request came from ${request.ip}`, {
    code: "forbidden_host",
  });
}

// A core with no team has no actor, and the local operator reads every value.
async function adminOnly(request: FastifyRequest): Promise<void> {
  const actor = request.teamActor ?? null;
  if (actor === null) return;
  const role = actor.subject?.role ?? null;
  if (role !== null && VALUE_ROLES.includes(role)) return;
  throw new HttpError(403, `a secret value is for an owner or admin; this user is ${role ?? "signed out"}`, {
    code: "forbidden_role",
    fields: { role },
  });
}

function noStore(reply: FastifyReply): void {
  reply.header("cache-control", "no-store");
}

export function registerProxyAccountRoutes(app: FastifyInstance, api: CoreApi, corePort: () => number | undefined): void {
  app.get("/api/proxy-accounts", () => api.listProxyAccounts());
  app.post("/api/proxy-accounts", async (request, reply) => {
    const account = await api.createProxyAccount(request.body);
    reply.code(201);
    return account;
  });
  app.patch("/api/proxy-accounts/:id", (request) => api.updateProxyAccount(param(request, "id"), request.body));
  app.get("/api/proxy-accounts/:id/pool", (request) => api.proxyAccountPool(param(request, "id")));
  app.delete("/api/proxy-accounts/:id", async (request, reply) => {
    await api.deleteProxyAccount(param(request, "id"));
    reply.code(204).send();
  });

  app.get("/api/proxy/providers/keys", () => api.listProviderKeys());
  app.delete("/api/proxy/providers/:provider/key", async (request, reply) => {
    await api.deleteProviderKey(param(request, "provider"));
    reply.code(204).send();
  });

  void app.register(async (scope) => {
    scope.addHook("onRequest", loopbackPeer);
    scope.addHook("onRequest", localHostGuard(corePort));
    scope.addHook("onRequest", adminOnly);
    scope.addHook("onSend", async (_request, reply) => noStore(reply));
    scope.get("/api/proxy-secrets/:name/value", (request) => api.proxySecretValue(param(request, "name")));
    scope.get("/api/proxy/providers/:provider/key/value", (request) => api.providerKeyValue(param(request, "provider")));
  });
}
