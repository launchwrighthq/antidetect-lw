// The extension routes of profile-extensions spec 2.13, the stage icon route of
// extensions-marketplace spec 2.5 and the managed-settings routes of
// extension-settings spec 2.8. The commit, the group assignment and the profile
// state answer with liveLoad (2.7). Each route parses its input and calls the
// extension library service. They live in their own Fastify scope, so the .crx
// upload gets a buffered multipart parser without touching the parser of the
// other routes.

import type { FastifyInstance, FastifyRequest } from "fastify";
import { unprocessable } from "./errors.ts";
import { ExtensionInputError, ExtensionRefusalError } from "./extensionRefusal.ts";
import { storeFailure } from "./storeCatalog/storeHttpErrors.ts";
import { requireStoreRef } from "./storeRef.ts";
import type { CommitOptions, ExtensionIcon, ExtensionLibraryService, StageRequest } from "./extensionLibrary.ts";
import { MULTIPART_BODY_LIMIT, readMultipartFile } from "./multipartFile.ts";
import type { ProfileExtensionState } from "./extensionStore.ts";

function param(request: FastifyRequest, name: string): string {
  return (request.params as Record<string, string>)[name] ?? "";
}

function objectBody(body: unknown, hint: string): Record<string, unknown> {
  if (body === undefined || body === null) return {};
  if (typeof body !== "object" || Array.isArray(body) || Buffer.isBuffer(body)) {
    throw unprocessable(`the body is not an object; send ${hint}`);
  }
  return body as Record<string, unknown>;
}

function stageRequest(request: FastifyRequest, allowStore: boolean): StageRequest {
  const contentType = request.headers["content-type"] ?? "";
  if (Buffer.isBuffer(request.body) && /^multipart\/form-data/i.test(contentType)) {
    const file = readMultipartFile(request.body, contentType, "file");
    return { source: "crx", bytes: file.bytes, fileName: file.fileName };
  }
  const hint = allowStore
    ? '{"source":"store","ref":"<link or id>"}, {"source":"folder","path":"/abs/path"} or a multipart .crx in "file"'
    : '{"source":"folder","path":"/abs/path"} or a multipart .crx in "file"';
  const body = objectBody(request.body, hint);
  if (allowStore && body.source === "store" && typeof body.ref === "string") {
    return { source: "store", ref: requireStoreRef(body.ref) };
  }
  if (body.source === "folder" && typeof body.path === "string") return { source: "folder", path: body.path };
  throw unprocessable(`the stage body is not valid; send ${hint}`, { code: "invalid_stage_body" });
}

function profileState(body: unknown): ProfileExtensionState | null {
  const state = objectBody(body, '{"state":"on"}, "off" or "inherit"').state;
  if (state === "on" || state === "off") return state;
  if (state === "inherit") return null;
  throw unprocessable(`state ${JSON.stringify(state)} is not "on", "off" or "inherit"`, { code: "invalid_state" });
}

function groupIdList(ids: unknown): string[] {
  if (!Array.isArray(ids) || !ids.every((id) => typeof id === "string")) {
    throw unprocessable('groupIds is not a list of group ids; send {"groupIds":[...]}');
  }
  return ids;
}

// {"settings":{...}} writes the user's values, {"settings":null} resets them.
function managedSettingsBody(body: unknown): Record<string, unknown> | null {
  const settings = objectBody(body, '{"settings":{...}} or {"settings":null}').settings;
  if (settings === null) return null;
  if (typeof settings !== "object" || Array.isArray(settings)) {
    throw unprocessable('settings is not an object; send {"settings":{...}} or {"settings":null}', {
      code: "invalid_managed_settings",
    });
  }
  return settings as Record<string, unknown>;
}

function allProfilesFlag(value: unknown, hint: string): boolean | undefined {
  if (value === undefined || typeof value === "boolean") return value;
  throw unprocessable(`allProfiles is not true or false; send ${hint}`, { code: "invalid_input" });
}

const GROUPS_HINT = '{"groupIds":[...],"allProfiles":true}';

// An absent allProfiles keeps the stored value.
function groupAssignment(body: unknown): { groupIds: string[]; allProfiles: boolean | undefined } {
  const fields = objectBody(body, GROUPS_HINT);
  return { groupIds: groupIdList(fields.groupIds), allProfiles: allProfilesFlag(fields.allProfiles, GROUPS_HINT) };
}

const COMMIT_HINT = '{"groupIds":[...],"allProfiles":true,"acceptRisks":[...]} or no body';

// No body or {} commits into the library only (extensions-marketplace spec 2.6).
function commitOptions(body: unknown): CommitOptions {
  const fields = objectBody(body, COMMIT_HINT);
  const options: CommitOptions = {};
  if (fields.groupIds !== undefined) options.groupIds = groupIdList(fields.groupIds);
  const allProfiles = allProfilesFlag(fields.allProfiles, COMMIT_HINT);
  if (allProfiles !== undefined) options.allProfiles = allProfiles;
  if (fields.acceptRisks !== undefined) options.acceptRisks = riskCodeList(fields.acceptRisks);
  return options;
}

function riskCodeList(value: unknown): string[] {
  if (!Array.isArray(value) || !value.every((code) => typeof code === "string")) {
    throw unprocessable('acceptRisks must be a list of risk codes, such as ["proxy_permission"]', { code: "invalid_input" });
  }
  return value;
}

// A bad path is 422, a refused package 422 with its code, and a store failure
// answers its code of extensions-marketplace spec 2.9. context names the call
// in the service journal. The install_extension tool uses it too.
export function extensionHttpError(error: unknown, context: string): unknown {
  if (error instanceof ExtensionInputError) return unprocessable(error.message, { code: "invalid_input", cause: error });
  if (error instanceof ExtensionRefusalError) {
    return unprocessable(error.message, { code: error.refusal.code, cause: error });
  }
  return storeFailure(error, context);
}

export type StagedIconReader = (stageId: string) => Promise<ExtensionIcon>;

export function registerExtensionRoutes(
  app: FastifyInstance,
  library: () => ExtensionLibraryService,
  stagedIcon: StagedIconReader,
): void {
  void app.register(async (scope) => {
    scope.addContentTypeParser(
      "multipart/form-data",
      { parseAs: "buffer", bodyLimit: MULTIPART_BODY_LIMIT },
      (_request, body, done) => done(null, body),
    );
    // A throw here goes on to the error handler of the root scope.
    scope.setErrorHandler((error, request) => {
      throw extensionHttpError(error, `${request.method} ${request.url}`);
    });

    scope.get("/api/extensions", () => library().library());
    scope.post("/api/extensions/stage", (request) => library().stage(stageRequest(request, true)));
    scope.post("/api/extensions/stage/:stageId/commit", (request) =>
      library().commit(param(request, "stageId"), commitOptions(request.body)),
    );
    scope.delete("/api/extensions/stage/:stageId", async (request, reply) => {
      await library().cancel(param(request, "stageId"));
      reply.code(204).send();
    });
    scope.get("/api/extensions/stage/:stageId/icon", async (request, reply) => {
      const icon = await stagedIcon(param(request, "stageId"));
      reply.header("content-type", icon.contentType).header("cache-control", "no-cache");
      return reply.send(icon.bytes);
    });
    scope.post("/api/extensions/check-updates", (request) => {
      const staleOnly = objectBody(request.body, '{"staleOnly":true}').staleOnly === true;
      return library().checkUpdates({ staleOnly });
    });
    scope.post("/api/extensions/:id/check-update", (request) => library().checkUpdate(param(request, "id")));
    scope.post("/api/extensions/:id/update", (request) => {
      const accept = objectBody(request.body, '{"acceptPermissions":true}').acceptPermissions === true;
      return library().applyUpdate(param(request, "id"), { acceptPermissions: accept });
    });
    scope.post("/api/extensions/:id/rollback", (request) => library().rollback(param(request, "id")));
    scope.post("/api/extensions/:id/replace", (request) =>
      library().replace(param(request, "id"), stageRequest(request, false)),
    );
    scope.get("/api/extensions/:id/managed-settings", (request) => library().managedSettings(param(request, "id")));
    scope.put("/api/extensions/:id/managed-settings", (request) =>
      library().setManagedSettings(param(request, "id"), managedSettingsBody(request.body)),
    );
    scope.put("/api/extensions/:id/groups", (request) => {
      const { groupIds, allProfiles } = groupAssignment(request.body);
      return library().setGroups(param(request, "id"), groupIds, allProfiles);
    });
    scope.delete("/api/extensions/:id", async (request, reply) => {
      const removeData = (request.query as { removeData?: string }).removeData === "true";
      await library().remove(param(request, "id"), { removeData });
      reply.code(204).send();
    });
    scope.get("/api/extensions/:id/icon", async (request, reply) => {
      const icon = await library().icon(param(request, "id"));
      reply.header("content-type", icon.contentType).header("cache-control", "no-cache");
      return reply.send(icon.bytes);
    });

    scope.get("/api/profiles/:id/extensions", (request) => library().profileExtensions(param(request, "id")));
    scope.put("/api/profiles/:id/extensions/:extensionId", (request) =>
      library().setProfileState(param(request, "id"), param(request, "extensionId"), profileState(request.body)),
    );
    scope.post("/api/profiles/:id/extensions/:extensionId/remove-data", (request) =>
      library().removeData(param(request, "id"), param(request, "extensionId")),
    );
  });
}
