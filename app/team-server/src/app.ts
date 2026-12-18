// Builds one team server replica: migrate, register the routes, start the
// scheduler. main.ts and the tests call it.
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import Fastify, { type FastifyInstance } from "fastify";
import type { ServerConfig } from "./config.ts";
import type { ServerContext } from "./context.ts";
import { openDb } from "./db/pool.ts";
import { migrate } from "./db/migrate.ts";
import { teamErrorHandler } from "./errors.ts";
import { startScheduler, type Scheduler } from "./scheduler.ts";
import { createObjectStore } from "./storage/objectStore.ts";
import { registerAccountRoutes } from "./routes/index.ts";
import { registerProfileRoutes } from "./profiles/profileRoutes.ts";
import { registerEventRoutes } from "./events/eventRoutes.ts";
import { scheduledJobs } from "./jobs/index.ts";

export const MIGRATIONS_DIR = fileURLToPath(new URL("../migrations/", import.meta.url));

export interface TeamServerOptions {
  now?: () => Date;
  schedulerIntervalMs?: number;
  logger?: boolean;
}

export interface TeamServer {
  app: FastifyInstance;
  ctx: ServerContext;
  replicaId: string;
  scheduler: Scheduler;
  close(): Promise<void>;
}

export async function buildTeamServer(config: ServerConfig, options: TeamServerOptions = {}): Promise<TeamServer> {
  const db = openDb(config.databaseUrl);
  try {
    await migrate(db, MIGRATIONS_DIR);
  } catch (error) {
    await db.close();
    throw error;
  }
  const store = createObjectStore(config.s3);
  const replicaId = randomUUID();
  const ctx: ServerContext = { db, store, config, replicaId, now: options.now ?? (() => new Date()) };

  const app = Fastify({ logger: options.logger ?? false, bodyLimit: 4 * 1024 * 1024 });
  app.setErrorHandler(teamErrorHandler);
  registerAccountRoutes(app, ctx);
  registerProfileRoutes(app, ctx);
  registerEventRoutes(app, ctx);

  const scheduler = startScheduler(ctx, scheduledJobs(ctx), options.schedulerIntervalMs, app.log);
  return {
    app,
    ctx,
    replicaId,
    scheduler,
    async close() {
      await scheduler.stop();
      await app.close();
      await db.close();
    },
  };
}
