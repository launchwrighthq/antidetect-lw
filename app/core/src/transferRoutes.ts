// The export, backup and restore routes of profile-backup-transfer spec 2.13
// (D12). They run in their own scope, so the multipart parser serves the import
// route only. Errors keep the { message, code, ...fields } body of httpApi.ts.

import { createReadStream } from "node:fs";
import { basename } from "node:path";
import type { FastifyInstance } from "fastify";
import type { CoreApi } from "./coreApi.ts";
import { unprocessable } from "./errors.ts";
import { registerImportMultipart, withImportUpload } from "./importMultipart.ts";
import type { ExportRequest } from "./transfer/exportService.ts";
import type { ClashChoice } from "./transfer/restoreTypes.ts";

function paramsId(request: { params: unknown }): string {
  return (request.params as { id: string }).id;
}

function bodyObject(body: unknown, shape: string): Record<string, unknown> {
  if (body === undefined || body === null) return {};
  if (typeof body !== "object" || Array.isArray(body)) throw unprocessable(`the body is not an object; send ${shape}`);
  return body as Record<string, unknown>;
}

function exportBody(body: unknown): ExportRequest {
  const fields = bodyObject(body, '{ "passphrase": "...", "includeSecrets": true }');
  return { passphrase: fields.passphrase, includeSecrets: fields.includeSecrets };
}

// A plain ASCII name for an older client, and the UTF-8 name of RFC 6266.
function attachment(fileName: string): string {
  const ascii = fileName.replace(/[^\x20-\x7e]|["\\]/g, "_");
  const encoded = encodeURIComponent(fileName).replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

// A backup restore preselects Replace (spec 2.9).
function backupClash(body: unknown): ClashChoice {
  const onClash = bodyObject(body, '{ "onClash": "replace" }').onClash ?? "replace";
  if (onClash !== "replace" && onClash !== "copy") {
    throw unprocessable(`onClash ${JSON.stringify(onClash)} is not "replace" or "copy"`, { code: "invalid_on_clash" });
  }
  return onClash;
}

export function registerTransferRoutes(app: FastifyInstance, api: CoreApi): void {
  app.post("/api/profiles/:id/export", async (request, reply) => {
    const answer = await api.exportProfile(paramsId(request), exportBody(request.body));
    return reply.code(202).send(answer);
  });
  app.get("/api/profiles/:id/export-size", (request) => api.exportSize(paramsId(request)));
  app.get("/api/transfer-jobs/:id", (request) => api.transferJob(paramsId(request)));
  app.get("/api/transfer-jobs/:id/file", async (request, reply) => {
    const file = await api.exportFile(paramsId(request));
    return reply
      .header("content-type", "application/octet-stream")
      .header("content-length", String(file.size))
      .header("content-disposition", attachment(basename(file.path)))
      .send(createReadStream(file.path));
  });

  void app.register(async (scope) => {
    registerImportMultipart(scope);
    scope.post("/api/profiles/import", async (request, reply) => {
      const answer = await withImportUpload(request, (upload) => api.importArchive(upload));
      return reply.code("restoredId" in answer ? 201 : 200).send(answer);
    });
  });

  app.post("/api/profiles/:id/backups", async (request, reply) => {
    return reply.code(202).send(await api.backUpNow(paramsId(request)));
  });
  app.get("/api/backups", (request) => api.listBackups((request.query as { profileId?: string }).profileId));
  app.get("/api/backups/:id", (request) => api.previewBackup(paramsId(request)));
  app.post("/api/backups/:id/restore", async (request, reply) => {
    return reply.code(201).send(await api.restoreBackup(paramsId(request), backupClash(request.body)));
  });
  app.delete("/api/backups/:id", async (request, reply) => {
    await api.deleteBackup(paramsId(request));
    return reply.code(204).send();
  });
  app.post("/api/backups/recovery-key", () => api.recoveryKey());
}
