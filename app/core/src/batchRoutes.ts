// The batch routes (bulk-actions spec 2.2, D1). A start validates the whole
// request and refuses before any write; the job then runs in the core, so a
// client can close and read the batch later. The two routes that carry CSV text
// raise the body limit, so a file up to 4 MiB reaches the csv_too_large check of
// csvParse.ts. A larger body gets the same code from the error handler.

import type { FastifyInstance } from "fastify";
import { BATCH_ACTIONS, BATCH_MAX_ITEMS, CSV_MAX_BYTES, type BatchAction, type LaunchOrigin } from "@antidetect/contracts";
import { HttpError, isBodyTooLarge, unprocessable } from "./errors.ts";
import { invalidParams, isProfileAction, planProfileAction } from "./batchActions.ts";
import type { BatchPlan } from "./batchPlan.ts";
import type { BatchJobs } from "./batchRunner.ts";
import type { BatchDto } from "./batchDto.ts";
import { planCreateFromCsv, previewCsv } from "./csvBatch.ts";
import { planCreateMany } from "./createMany.ts";
import { planAssignProxy } from "./proxyAssign.ts";
import { planRestore } from "./restorePlan.ts";
import { requestOrigin } from "./launchOrigin.ts";

const CSV_BODY_LIMIT = 4 * 1024 * 1024;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function batchAction(value: unknown): BatchAction {
  if (typeof value === "string" && (BATCH_ACTIONS as readonly string[]).includes(value)) return value as BatchAction;
  throw invalidParams(`action ${JSON.stringify(value)} is not one of ${BATCH_ACTIONS.join(", ")}`);
}

function profileIdList(value: unknown): string[] {
  if (!Array.isArray(value) || !value.every((id) => typeof id === "string" && id !== "")) {
    throw invalidParams("profileIds must be a list of profile ids");
  }
  if (value.length > BATCH_MAX_ITEMS) {
    throw new HttpError(413, `a batch takes at most ${BATCH_MAX_ITEMS} profiles; ${value.length} were sent`, {
      code: "too_many_items",
      fields: { limit: BATCH_MAX_ITEMS, count: value.length },
    });
  }
  if (value.length === 0) throw unprocessable("the batch names no profile", { code: "no_profiles" });
  return value as string[];
}

async function planBatch(jobs: BatchJobs, body: unknown, origin?: LaunchOrigin): Promise<{ action: BatchAction; plan: BatchPlan }> {
  if (!isRecord(body)) throw invalidParams("the batch body is not an object; send {action, profileIds?, params?}");
  const action = batchAction(body.action);
  const params = body.params ?? {};
  if (!isRecord(params)) throw invalidParams("params must be an object");
  const { deps } = jobs;
  if (action === "createFromCsv") return { action, plan: await planCreateFromCsv(deps, params) };
  if (action === "createMany") return { action, plan: await planCreateMany(deps, params) };
  const profileIds = profileIdList(body.profileIds);
  if (action === "assignProxy") return { action, plan: await planAssignProxy(deps, profileIds, params) };
  if (action === "restore") return { action, plan: await planRestore(deps, profileIds, params, origin) };
  if (isProfileAction(action)) return { action, plan: await planProfileAction(deps, action, profileIds, params, origin) };
  throw invalidParams(`action ${action} has no planner`);
}

function csvBodyTooLarge(contentLength: string | undefined): HttpError {
  return new HttpError(413, `the request body is ${contentLength ?? "over " + CSV_BODY_LIMIT} bytes; a CSV file takes ${CSV_MAX_BYTES} bytes (2 MiB) at most`, {
    code: "csv_too_large",
    fields: { limit: CSV_MAX_BYTES },
  });
}

function registerCsvRoutes(app: FastifyInstance, jobs: BatchJobs): void {
  void app.register(async (scope) => {
    // A throw here goes to the error handler of the root, which writes the body.
    scope.setErrorHandler((error, request) => {
      if (isBodyTooLarge(error)) throw csvBodyTooLarge(request.headers["content-length"]);
      throw error;
    });
    scope.post("/api/batches", { bodyLimit: CSV_BODY_LIMIT }, async (request, reply): Promise<BatchDto> => {
      const { action, plan } = await planBatch(jobs, request.body, requestOrigin(request));
      reply.code(201);
      return jobs.runner.start(action, plan);
    });
    scope.post("/api/profiles/csv/preview", { bodyLimit: CSV_BODY_LIMIT }, (request) => previewCsv(jobs.deps, request.body));
  });
}

export function registerBatchRoutes(app: FastifyInstance, jobs: BatchJobs): void {
  registerCsvRoutes(app, jobs);
  app.get("/api/batches", (request) => {
    const state = (request.query as { state?: string }).state;
    if (state !== undefined && state !== "active") throw invalidParams(`state ${JSON.stringify(state)} is not "active"`);
    return jobs.store.list(state === "active");
  });
  app.get("/api/batches/:id", (request) => jobs.runner.read((request.params as { id: string }).id));
  app.post("/api/batches/:id/cancel", (request) => jobs.runner.cancel((request.params as { id: string }).id));
}
