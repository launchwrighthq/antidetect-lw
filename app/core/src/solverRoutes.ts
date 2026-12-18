// The solver routes of captcha-solvers spec 2.12 (D8, D10, R3). Each route parses
// its params and calls the solver service. A settings value out of range answers
// 400 with the field it names. The key routes are write-only: no route answers a
// key, and no refusal repeats the value it got.

import type { FastifyInstance } from "fastify";
import { PROVIDER_IDS, SolverSettingsError, type ProviderId } from "@antidetect/contracts";
import { HttpError, notFound } from "./errors.ts";
import type { SolverService } from "./solvers/types.ts";

export const SOLVER_EVENTS_LIMIT = 50;
export const SOLVER_EVENTS_LIMIT_MAX = 500;
export const SOLVER_KEY_MAX_LENGTH = 512;

function fieldError(field: string, message: string): HttpError {
  return new HttpError(400, message, { code: "invalid_solver_setting", fields: { field } });
}

function providerOf(request: { params: unknown }): ProviderId {
  const provider = (request.params as { provider: string }).provider;
  if (!(PROVIDER_IDS as readonly string[]).includes(provider)) {
    throw notFound(`${JSON.stringify(provider)} is not a solver provider; use one of ${PROVIDER_IDS.join(", ")}`);
  }
  return provider as ProviderId;
}

function keyValue(body: unknown): string {
  const value: unknown = typeof body === "object" && body !== null ? (body as { value?: unknown }).value : undefined;
  if (typeof value !== "string" || value.trim() === "" || value.length > SOLVER_KEY_MAX_LENGTH) {
    throw fieldError("value", `value must be a non-empty string of at most ${SOLVER_KEY_MAX_LENGTH} characters`);
  }
  return value.trim();
}

function eventsQuery(query: unknown): { limit: number; profileId?: string } {
  const raw = (query ?? {}) as Record<string, string | undefined>;
  const limit = raw.limit === undefined ? SOLVER_EVENTS_LIMIT : Number(raw.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > SOLVER_EVENTS_LIMIT_MAX) {
    throw fieldError("limit", `limit must be a whole number from 1 to ${SOLVER_EVENTS_LIMIT_MAX}`);
  }
  return raw.profileId ? { limit, profileId: raw.profileId } : { limit };
}

function updateSettings(solvers: SolverService, patch: unknown): void {
  try {
    solvers.updateSettings(patch);
  } catch (error) {
    if (error instanceof SolverSettingsError) throw fieldError(error.field, error.message);
    throw error;
  }
}

export function registerSolverRoutes(app: FastifyInstance, solvers: () => SolverService): void {
  app.get("/api/solvers", () => solvers().view());
  app.patch("/api/solvers", (request) => {
    updateSettings(solvers(), request.body ?? {});
    return solvers().view();
  });
  app.get("/api/solvers/events", (request) => {
    const { limit, profileId } = eventsQuery(request.query);
    return solvers().events(limit, profileId);
  });
  app.post("/api/solvers/:provider/test", (request) => solvers().testProvider(providerOf(request)));
  app.put("/api/solver-keys/:provider", async (request, reply) => {
    await solvers().setKey(providerOf(request), keyValue(request.body));
    reply.code(204).send();
  });
  app.delete("/api/solver-keys/:provider", async (request, reply) => {
    await solvers().removeKey(providerOf(request));
    reply.code(204).send();
  });
}
