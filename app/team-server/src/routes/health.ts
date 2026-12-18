// GET /v1/health: the replica id lets a caller see that two replicas answer.
import { readFileSync } from "node:fs";
import type { FastifyInstance } from "fastify";
import type { HealthResponse } from "@antidetect/contracts";
import type { ServerContext } from "../context.ts";

const SERVER_VERSION = (
  JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as { version: string }
).version;

export function registerHealthRoutes(app: FastifyInstance, ctx: ServerContext): void {
  app.get("/v1/health", async (): Promise<HealthResponse> => {
    await ctx.db.query("SELECT 1");
    return { status: "ok", replicaId: ctx.replicaId, version: SERVER_VERSION };
  });
}
