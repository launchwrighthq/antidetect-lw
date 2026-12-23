// The profile routes that the language clients call, as OpenAPI 3.1 path items
// (client-languages spec 2.4). contracts/scripts/clientApiDocument.ts adds one
// path per tool and writes contracts/openapi/client-api.json. Result bodies are
// not in version 1 of the document. The shapes follow app/core/src/httpApi.ts,
// organisationRoutes.ts and cookieRoutes.ts.

import type { CookieExportRequest } from "./cookieApi.ts";
import type { CookieFileFormatOption } from "./cookieFileTypes.ts";
import { COOKIE_FILE_MAX_BYTES, type CookieImportMode } from "./cookieImportPlan.ts";
import type { ProxyType } from "./engineIpc.ts";

export type OpenApiOperation = Record<string, unknown>;
export type OpenApiPathItem = Partial<Record<"get" | "post" | "delete", OpenApiOperation>>;

export const PROFILE_ID_PARAMETER = "#/components/parameters/ProfileId";
export const ERROR_RESPONSE = "#/components/responses/Error";

const IMPORT_FORMATS: readonly CookieFileFormatOption[] = ["auto", "json", "netscape"];
const IMPORT_MODES: readonly CookieImportMode[] = ["merge", "replace"];
const EXPORT_FORMATS: readonly CookieExportRequest["format"][] = ["json", "netscape"];
const STATIC_PROXY_TYPES: readonly ProxyType[] = ["HTTP", "HTTPS", "SOCKS5"];

export const errorSchema = {
  type: "object",
  description: "Every error answer. The tool route always sets code. A profile route can answer message only.",
  properties: {
    code: { type: "string", description: "A stable error code, such as no_such_ref or not_launched." },
    message: { type: "string" },
  },
  required: ["message"],
  additionalProperties: true,
} as const;

export const staticProxySchema = {
  type: "object",
  properties: {
    type: { type: "string", enum: STATIC_PROXY_TYPES },
    host: { type: "string" },
    port: { type: "integer", minimum: 1, maximum: 65535 },
    username: { type: "string" },
    password: { type: "string" },
  },
  required: ["type", "host", "port"],
  additionalProperties: false,
} as const;

// The fields the clients send. The daemon takes more (CreateProfileRequest in app/core/src/dto.ts).
export const createProfileBodySchema = {
  type: "object",
  properties: {
    deviceProfileId: { type: "string", description: "A catalog device id. Unset picks a random real device." },
    name: { type: "string", description: "Required unless ephemeral. An ephemeral profile defaults to ephemeral-<short id>." },
    ephemeral: { type: "boolean", description: "true deletes the profile and its folder when it stops." },
    proxy: staticProxySchema,
  },
  additionalProperties: true,
} as const;

export const launchBodySchema = {
  type: "object",
  properties: {
    display: { type: "string", enum: ["visible", "hidden"], description: "Default visible." },
    startPages: { type: "boolean", description: "Default true: open the profile's start pages." },
  },
  additionalProperties: true,
} as const;

export const cookieExportBodySchema = {
  type: "object",
  properties: {
    format: { type: "string", enum: EXPORT_FORMATS },
    domains: { type: "array", items: { type: "string" }, description: "Only cookies of these domains. Unset exports all." },
  },
  required: ["format"],
  additionalProperties: false,
} as const;

function jsonBody(schema: object, required: boolean) {
  return { required, content: { "application/json": { schema } } };
}

function queryParameter(name: string, schema: object, description: string) {
  return { name, in: "query", required: false, description, schema };
}

const profileId = { $ref: PROFILE_ID_PARAMETER };

function operation(operationId: string, summary: string, fields: OpenApiOperation): OpenApiOperation {
  const responses = { ...(fields.responses as object), default: { $ref: ERROR_RESPONSE } };
  return { operationId, tags: ["profile"], summary, ...fields, responses };
}

const cookieImport = operation("importCookies", "Import a JSON or Netscape cookie file into the profile.", {
  description: `The body is the file bytes, ${COOKIE_FILE_MAX_BYTES} bytes at most. A running profile gets the cookies at once; a stopped one at its next start.`,
  parameters: [
    profileId,
    queryParameter("format", { type: "string", enum: IMPORT_FORMATS, default: "auto" }, "The file format."),
    queryParameter("mode", { type: "string", enum: IMPORT_MODES, default: "merge" }, "replace clears the profile's cookies first."),
    queryParameter("dryRun", { type: "string", enum: ["true", "false"], default: "false" }, "true checks the file and writes nothing."),
  ],
  requestBody: {
    required: true,
    content: { "application/octet-stream": { schema: { type: "string", contentMediaType: "application/octet-stream" } } },
  },
  responses: { "200": { description: "The import report." }, "413": { description: "The file is too large (cookie_file_too_large)." } },
});

const cookieExport = operation("exportCookies", "Export the cookies of the running profile as a file.", {
  parameters: [profileId],
  requestBody: jsonBody(cookieExportBodySchema, true),
  responses: {
    "200": {
      description: "The file text: application/json for json, text/plain for netscape.",
      headers: {
        "X-Cookie-Export-Count": { description: "The number of cookies in the file.", schema: { type: "string", pattern: "^[0-9]+$" } },
        "X-Cookie-Export-Left-Out": { description: "A JSON object: the count of cookies left out, by reason.", schema: { type: "string" } },
      },
    },
  },
});

// The backup routes of profile-backup-transfer spec 2.13, which the backup
// methods of live-backup spec 2.7 call.
const backUpProfile = operation("backUpProfile", "Start a backup of the profile. A running profile backs up live.", {
  parameters: [profileId],
  responses: { "202": { description: "{ job }: the backup job, state running." } },
});

const listBackups = operation("listBackups", "List the backups, newest first.", {
  parameters: [queryParameter("profileId", { type: "string" }, "Only the backups of this profile.")],
  responses: { "200": { description: "An array of backups: id, profileId, profileName, path, size, kind, live and createdAt." } },
});

const jobId = { name: "id", in: "path", required: true, description: "The job id.", schema: { type: "string" } };

const transferJob = operation("transferJob", "Read an export, backup or restore job.", {
  parameters: [jobId],
  responses: { "200": { description: "The job. state is running, done, failed or skipped; a failed job names its code in error." } },
});

const exportBodySchema = {
  type: "object",
  properties: {
    passphrase: { type: "string", minLength: 12, description: "The import needs it. The core stores and logs none of it." },
    includeSecrets: { type: "boolean", description: "Default true: the proxy password and the named secrets the proxy reads." },
  },
  required: ["passphrase"],
  additionalProperties: false,
} as const;

// The core reads the key before the first archive byte, so the fields come before the file part.
const importBodySchema = {
  type: "object",
  description: "Send passphrase or recoveryKey, then preview and onClash, then file, in this order.",
  properties: {
    passphrase: { type: "string", description: "The export passphrase. Send this or recoveryKey." },
    recoveryKey: { type: "string", description: "The backup recovery key, for a backup file of another install." },
    preview: { type: "string", enum: ["true", "false"], default: "false", description: "true answers the preview and writes nothing." },
    onClash: { type: "string", enum: ["replace", "copy"], description: "Needed when a profile with the archived id exists." },
    file: { type: "string", contentMediaType: "application/octet-stream", description: "The .adprofile or .adbackup file." },
  },
  required: ["file"],
} as const;

const exportProfile = operation("exportProfile", "Start an export of the profile to one encrypted .adprofile file.", {
  description: "The file goes to the export folder of the core machine. GET /api/transfer-jobs/{id}/file fetches it after the job is done.",
  parameters: [profileId],
  requestBody: jsonBody(exportBodySchema, true),
  responses: { "202": { description: "{ job }: the export job, kind export, state running." } },
});

const importProfile = operation("importProfile", "Import a profile from an .adprofile or .adbackup file.", {
  requestBody: {
    required: true,
    content: { "multipart/form-data": { schema: importBodySchema, encoding: { file: { contentType: "application/octet-stream" } } } },
  },
  responses: {
    "200": { description: "The import preview, for preview true. Nothing is written." },
    "201": { description: "The restore report, with restoredId and restoredName." },
    "409": { description: "A profile with the archived id exists and onClash is absent (profile_exists)." },
    "422": { description: "wrong_passphrase, not_a_profile_file, archive_damaged or engine_too_old." },
  },
});

const exportFile = operation("exportFile", "Download the file of a done export job.", {
  parameters: [jobId],
  responses: {
    "200": {
      description: "The archive bytes.",
      headers: { "Content-Disposition": { description: "Holds the file name of the export.", schema: { type: "string" } } },
      content: { "application/octet-stream": { schema: { type: "string", contentMediaType: "application/octet-stream" } } },
    },
    "404": { description: "The job is not a done export, or its file is gone (export_file_missing)." },
  },
});

export const clientRoutePaths: Readonly<Record<string, OpenApiPathItem>> = {
  "/api/health": {
    get: operation("health", "Report whether the daemon can launch a profile.", {
      responses: { "200": { description: "status ok and the engine kind." }, "503": { description: "status degraded, the engine kind and a reason." } },
    }),
  },
  "/api/devices": {
    get: operation("listDevices", "List the device summaries. A profile takes the id of one as deviceProfileId.", {
      responses: { "200": { description: "An array of device summaries. formFactor is desktop or mobile." } },
    }),
  },
  "/api/profiles": {
    get: operation("listProfiles", "List the profile summaries.", { responses: { "200": { description: "An array of profile summaries." } } }),
    post: operation("createProfile", "Create a saved or an ephemeral profile.", {
      requestBody: jsonBody(createProfileBodySchema, true),
      responses: { "200": { description: "The summary of the created profile, with its id." } },
    }),
  },
  "/api/profiles/{id}": {
    delete: operation("deleteProfile", "Delete the profile. The daemon stops it first when it runs.", {
      parameters: [profileId, queryParameter("permanent", { type: "string", enum: ["true", "false"], default: "false" }, "true deletes at once, past the trash.")],
      responses: { "204": { description: "The profile is deleted." } },
    }),
  },
  "/api/profiles/{id}/launch": {
    post: operation("launchProfile", "Launch the profile.", {
      parameters: [profileId],
      requestBody: jsonBody(launchBodySchema, false),
      responses: { "200": { description: "The launch acknowledgement with the session id." } },
    }),
  },
  "/api/profiles/{id}/stop": {
    post: operation("stopProfile", "Stop the profile. The daemon deletes an ephemeral one.", {
      parameters: [profileId],
      responses: { "200": { description: "The summary of the stopped profile." } },
    }),
  },
  "/api/profiles/{id}/show": {
    post: operation("showProfile", "Move the running profile to the desktop. An engine without the live move restarts.", {
      parameters: [profileId],
      responses: { "200": { description: "The launch acknowledgement with display and restarted." } },
    }),
  },
  "/api/profiles/{id}/hide": {
    post: operation("hideProfile", "Move the running profile off the desktop. A hidden profile stays hidden.", {
      parameters: [profileId],
      responses: { "200": { description: "The id and the display of the profile." } },
    }),
  },
  "/api/profiles/{id}/cookies/import": { post: cookieImport },
  "/api/profiles/{id}/cookies/export": { post: cookieExport },
  "/api/profiles/{id}/backups": { post: backUpProfile },
  "/api/backups": { get: listBackups },
  "/api/transfer-jobs/{id}": { get: transferJob },
  "/api/profiles/{id}/export": { post: exportProfile },
  "/api/profiles/import": { post: importProfile },
  "/api/transfer-jobs/{id}/file": { get: exportFile },
};
