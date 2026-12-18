// The HTTP+JSON API the UI reads (spec section 2.6). Every route is a thin
// adapter over CoreApi, mounted under /api to match app/ui/src/api/client.ts. The
// error handler turns a thrown error into a { message } body with the right
// status, the shape the UI HttpCoreClient reads. An HttpError adds its code and fields. A failure never leaks a stack
// trace to the client (code-limits: a user-visible failure is localized).

import type { AddressInfo } from "node:net";
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import { isLaunchDisplay, isLoopbackBind, type LaunchDisplay } from "@antidetect/contracts";
import { ProfileNotFoundError, GroupNotFoundError } from "@antidetect/profiles";
import { CoreApi } from "./coreApi.ts";
import { closeConnectionsWhileClosing } from "./httpClose.ts";
import { HttpError, NOT_FOUND_CODE, organisationHttpError, unprocessable } from "./errors.ts";
import { localNameGuard } from "./localHost.ts";
import { registerOrganisationRoutes } from "./organisationRoutes.ts";
import type { ProxyCountriesQuery } from "./proxyCountries.ts";
import { serveUi } from "./uiStatic.ts";
import { registerCookieRoutes } from "./cookieRoutes.ts";
import { registerProxyAccountRoutes } from "./proxyAccountRoutes.ts";
import { registerProxyRuleRoutes } from "./proxyRules/ruleRoutes.ts";
import { isFastifyClientError, registerToolRoute } from "./toolRoute.ts";
import { registerExtensionRoutes } from "./extensionRoutes.ts";
import { registerStoreRoutes } from "./storeCatalog/storeRoutes.ts";
import type { StoreCatalog } from "./storeCatalog/storeCatalog.ts";
import { registerCdpRoutes } from "./cdpRoutes.ts";
import { redactCdpPath } from "./cdpToken.ts";
import { registerTransferRoutes } from "./transferRoutes.ts";
import { registerWarmupRoutes } from "./warmupRoutes.ts";
import { registerSyncRoutes } from "./sync/syncRoutes.ts";
import { registerProfileBarRoutes } from "./profileBar/profileBarRoutes.ts";
import { registerBatchRoutes } from "./batchRoutes.ts";
import { requestOrigin } from "./launchOrigin.ts";
import { registerRestoreSetRoutes } from "./restoreSetRoutes.ts";
import type { RestoreSetService } from "./restoreSetService.ts";
import { registerSolverRoutes } from "./solverRoutes.ts";
import type { SolverService } from "./solvers/types.ts";
import { runAsActor } from "./team/requestActor.ts";
import type { BatchJobs } from "./batchRunner.ts";
import type {
  AppSettings,
  CreateProfileRequest,
  DeviceFilterQuery,
  ProxyProvider,
  SaveScriptInput,
  StaticProxyInput,
  UpdateProfileRequest,
} from "./dto.ts";

function statusOf(error: unknown): number {
  if (error instanceof HttpError) return error.statusCode;
  if (error instanceof ProfileNotFoundError || error instanceof GroupNotFoundError) return 404;
  return isFastifyClientError(error) ? error.statusCode! : 500;
}

function paramsId(request: { params: unknown }): string {
  return (request.params as { id: string }).id;
}

function paramsName(request: { params: unknown }): string {
  return (request.params as { name: string }).name;
}

function scriptBody(body: unknown): SaveScriptInput {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw unprocessable("the script body is not an object; send { source, name? }");
  }
  return body as SaveScriptInput;
}

function groupNameBody(body: unknown): string {
  const name = (body as { name?: unknown } | null)?.name;
  if (typeof name !== "string") {
    throw unprocessable('the rename body has no name; send { "name": "..." }', { code: "group_name_required" });
  }
  return name;
}

function launchBody(body: unknown): Record<string, unknown> {
  if (body === undefined || body === null) return {};
  if (typeof body !== "object" || Array.isArray(body)) {
    throw unprocessable('the launch body is not an object; send {"display": "visible"} or {"display": "hidden"}', {
      code: "invalid_display",
    });
  }
  return body as Record<string, unknown>;
}

// No body or {} launches visible (hidden-display spec 2.5, D5).
function launchDisplay(body: unknown): LaunchDisplay {
  const display: unknown = launchBody(body).display;
  if (display === undefined) return "visible";
  if (!isLaunchDisplay(display)) {
    throw unprocessable(`display ${JSON.stringify(display)} is not "visible" or "hidden"`, { code: "invalid_display" });
  }
  return display;
}

// No startPages opens the start pages (organisation spec 2.9).
function launchStartPages(body: unknown): boolean {
  const startPages: unknown = launchBody(body).startPages;
  if (startPages === undefined) return true;
  if (typeof startPages !== "boolean") {
    throw unprocessable(`startPages ${JSON.stringify(startPages)} is not true or false`, { code: "invalid_start_pages" });
  }
  return startPages;
}

function errorBody(error: unknown, status: number, text: string): Record<string, unknown> {
  if (status === 500) return { message: "internal error" };
  if (status === 404 && !(error instanceof HttpError)) return { message: text, code: NOT_FOUND_CODE };
  if (!(error instanceof HttpError)) return { message: text };
  return { ...error.fields, message: text, ...(error.code === undefined ? {} : { code: error.code }) };
}

// The team parts of the API (team-sharing spec 2.3, 2.4): the auth hook that
// sets request.teamActor, and the route registrations of the team modules.
export interface HttpTeamOptions {
  authHook: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
  routes: Array<(app: FastifyInstance) => void>;
}

export { currentRequestActor } from "./team/requestActor.ts";

export interface HttpApiOptions {
  // The built UI that the core serves at its root.
  uiDir?: string;
  // Which engine a launch starts. A client that posts as a real person checks
  // it on /api/health and refuses "fake", the reference engine for tests.
  engine?: "real" | "fake";
  // Whether a usable engine resolves right now (server-no-gpu spec 2.6, D8). The
  // health route answers "ok" only when it returns true, else 503 "degraded".
  // Absent, readiness is engine === "real".
  engineReady?: () => boolean;
  // Absent, as in a core with no team, no hook runs and no team route exists.
  team?: HttpTeamOptions;
  // The port the core listens on, for the Host check of the cookie and secret value
  // routes (cookie spec D12). Absent, the check takes the port of the connection.
  corePort?: () => number | undefined;
  // The host the core binds (ANTIDETECT_HOST). On a loopback bind, the default, every
  // route refuses a foreign Host name (cookie spec A3).
  bindHost?: string;
  // The batch jobs (bulk-actions spec 2.2). Absent, the batch routes are not mounted.
  batches?: BatchJobs;
  // Stop all and the restore set (stop-all-restore spec 2.2). Absent, those routes are not mounted.
  restore?: RestoreSetService;
  // The captcha solver service (captcha-solvers spec 2.12). Absent, the solver routes answer 501.
  solvers?: SolverService;
  // The store catalog (extensions-marketplace spec 2.3 to 2.5). Absent, the store routes and
  // the stage icon route answer 501.
  storeCatalog?: StoreCatalog;
}

function solverService(options: HttpApiOptions): SolverService {
  if (!options.solvers) throw new HttpError(501, "the captcha solvers are not set up in this core", { code: "solvers_unavailable" });
  return options.solvers;
}

function storeCatalog(options: HttpApiOptions): StoreCatalog {
  if (!options.storeCatalog) throw new HttpError(501, "the store catalog is not set up in this core", { code: "store_unavailable" });
  return options.storeCatalog;
}

export function buildHttpApi(api: CoreApi, options: HttpApiOptions = {}): FastifyInstance {
  const app = Fastify({ logger: false });
  if (isLoopbackBind(options.bindHost)) app.addHook("onRequest", localNameGuard);
  if (options.uiDir) serveUi(app, options.uiDir);
  closeConnectionsWhileClosing(app);

  app.setErrorHandler((thrown: unknown, request, reply) => {
    const error = organisationHttpError(thrown);
    const status = statusOf(error);
    const text = error instanceof Error ? error.message : String(error);
    // The Fastify logger is off, so a 500 goes to stderr (the service journal)
    // with the route and the stack; the client sees only "internal error".
    if (status === 500) {
      const detail = error instanceof Error && error.stack ? error.stack : text;
      process.stderr.write(`${request.method} ${redactCdpPath(request.url)} failed: ${detail}\n`);
    }
    reply.code(status).send(errorBody(error, status, text));
  });

  if (options.team) {
    app.addHook("onRequest", options.team.authHook);
    app.addHook("onRequest", (request, _reply, done) => runAsActor(request.teamActor, done));
    for (const register of options.team.routes) register(app);
  }

  registerOrganisationRoutes(app, api);
  app.get("/api/profiles/:id", (request) => api.getProfile(paramsId(request)));
  app.post("/api/profiles", (request) => api.createProfile(request.body as CreateProfileRequest));
  app.patch("/api/profiles/:id", (request) =>
    api.updateProfile(paramsId(request), request.body as UpdateProfileRequest),
  );
  app.post("/api/profiles/:id/clone", (request) => api.cloneProfile(paramsId(request)));
  app.post("/api/profiles/:id/launch", (request) =>
    api.launchProfile(paramsId(request), launchDisplay(request.body), launchStartPages(request.body), false, requestOrigin(request)),
  );
  app.post("/api/profiles/:id/show", (request) => api.showProfile(paramsId(request), requestOrigin(request)));
  app.post("/api/profiles/:id/hide", (request) => api.hideProfile(paramsId(request), requestOrigin(request)));
  app.post("/api/profiles/:id/stop", (request) => api.stopProfile(paramsId(request), requestOrigin(request)));
  app.post("/api/profiles/:id/focus", (request) => api.focusProfile(paramsId(request)));
  app.post("/api/profiles/:id/raise", (request) => api.raiseProfile(paramsId(request)));
  registerToolRoute(app, api);
  registerCookieRoutes(app, { cookies: () => api.cookieService(), corePort: options.corePort ?? (() => undefined) });
  registerCdpRoutes(app, { cdpSession: (id) => api.cdpSession(id), listenPort: () => api.cdpListenPort() });
  app.addHook("onListen", async function () {
    api.listening((this.server.address() as AddressInfo).port);
  });
  app.post("/api/profiles/:id/engine-snapshot/restore", (request) => api.restoreEngineSnapshot(paramsId(request)));
  if (options.batches) registerBatchRoutes(app, options.batches);
  if (options.restore) registerRestoreSetRoutes(app, options.restore);
  registerTransferRoutes(app, api);
  app.post("/api/profiles/:id/self-test", (request) => api.runSelfTest(paramsId(request)));
  app.get("/api/profiles/:id/self-test", (request) => api.getLatestSelfTest(paramsId(request)));

  app.get("/api/groups", () => api.listGroups());
  app.post("/api/groups", (request) => api.createGroup((request.body as { name: string }).name));
  app.delete("/api/groups/:id", async (request, reply) => {
    await api.deleteGroup(paramsId(request));
    reply.code(204).send();
  });
  app.put("/api/groups/:id/default", (request) =>
    api.setGroupDefault(paramsId(request), (request.body as { isDefault: boolean }).isDefault),
  );
  app.patch("/api/groups/:id", (request) => api.renameGroup(paramsId(request), groupNameBody(request.body)));

  app.get("/api/devices", (request) => api.listDevices(request.query as DeviceFilterQuery));
  app.get("/api/devices/:id", (request) => api.getDevice(paramsId(request)));

  app.get("/api/presets", () => api.listPresets());

  app.post("/api/proxy/check", (request) => api.checkProxy(request.body as StaticProxyInput));
  app.post("/api/profiles/:id/proxy/check", (request) => api.checkProfileProxy(paramsId(request)));
  app.post("/api/proxy/providers/:provider/key", async (request, reply) => {
    const provider = (request.params as { provider: ProxyProvider }).provider;
    await api.saveProviderKey(provider, (request.body as { apiKey: string }).apiKey);
    reply.code(204).send();
  });
  app.post("/api/proxy/providers/:provider/import", (request) =>
    api.importProviderEndpoints(
      (request.params as { provider: ProxyProvider }).provider,
      (request.query as { country?: string }).country,
    ),
  );

  // Provider and script proxies (spec 2026-11-19-programmable-proxy 2.9).
  app.get("/api/profiles/:id/proxy/lease", (request) => api.getProxyLease(paramsId(request)));
  app.post("/api/profiles/:id/proxy/renew", (request) => api.renewProxyLease(paramsId(request)));
  app.get("/api/profiles/:id/proxy/events", (request) => api.listProxyLeaseEvents(paramsId(request)));

  registerProxyRuleRoutes(app, { rules: () => api.proxyRuleActions(), tabRequests: () => api.tabProxyRequests() });

  app.get("/api/proxy-scripts", () => api.listProxyScripts());
  app.post("/api/proxy-scripts", async (request, reply) => {
    reply.code(201);
    return api.createProxyScript(scriptBody(request.body));
  });
  app.get("/api/proxy-scripts/:id", (request) => api.getProxyScript(paramsId(request)));
  app.put("/api/proxy-scripts/:id", (request) => api.updateProxyScript(paramsId(request), scriptBody(request.body)));
  app.delete("/api/proxy-scripts/:id", async (request, reply) => {
    api.deleteProxyScript(paramsId(request));
    reply.code(204).send();
  });
  app.post("/api/proxy-scripts/:id/duplicate", async (request, reply) => {
    reply.code(201);
    return api.duplicateProxyScript(paramsId(request));
  });
  app.post("/api/proxy-scripts/:id/test", (request) => api.testProxyScript(paramsId(request), request.body));

  app.get("/api/proxy/countries", (request) => api.listProxyCountries(request.query as ProxyCountriesQuery));
  app.get("/api/proxy-secrets", () => api.listProxySecrets());
  app.put("/api/proxy-secrets/:name", async (request, reply) => {
    const body = (request.body ?? {}) as { value?: unknown };
    await api.setProxySecret(paramsName(request), body.value);
    reply.code(204).send();
  });
  app.delete("/api/proxy-secrets/:name", async (request, reply) => {
    await api.deleteProxySecret(paramsName(request));
    reply.code(204).send();
  });
  registerProxyAccountRoutes(app, api, options.corePort ?? (() => undefined));

  registerExtensionRoutes(app, () => api.extensionLibrary(), (stageId) => storeCatalog(options).stagedIcon(stageId));
  registerStoreRoutes(app, () => storeCatalog(options));
  registerWarmupRoutes(app, api);

  app.get("/api/machine-checks", () => api.machineChecks());

  // The engine store (engine-version-updates spec 2.13).
  app.get("/api/engines", () => api.listEngines());
  app.post("/api/engines/rescan", () => api.rescanEngines());
  app.delete("/api/engines/:version", async (request, reply) => {
    await api.removeEngine((request.params as { version: string }).version);
    reply.code(204).send();
  });
  registerSyncRoutes(app, () => api.syncService());
  registerProfileBarRoutes(app, () => api.profileBar());
  registerSolverRoutes(app, () => solverService(options));

  app.get("/api/settings", () => api.getSettings());
  app.patch("/api/settings", (request) => api.updateSettings(request.body as Partial<AppSettings>));

  app.get("/api/health", (_request, reply) => {
    const engine = options.engine ?? "fake";
    const ready = options.engineReady ? options.engineReady() : engine === "real";
    if (ready) return { status: "ok", engine };
    reply.code(503);
    const reason = engine === "real" ? "no usable engine is installed" : "the fake test engine runs; install a real engine";
    return { status: "degraded", engine, reason };
  });

  return app;
}
