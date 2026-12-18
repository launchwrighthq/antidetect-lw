// The Stop all and restore set routes (stop-all-restore spec 2.2). None takes a body.

import type { FastifyInstance } from "fastify";
import type { RestoreSetService } from "./restoreSetService.ts";

export function registerRestoreSetRoutes(app: FastifyInstance, restore: RestoreSetService): void {
  app.post("/api/running/stop", async (_request, reply) => {
    const ack = await restore.stopAll();
    reply.code(202);
    return ack;
  });
  // A null body must go out as JSON null, not as an empty reply.
  app.get("/api/restore-set", (_request, reply) => reply.type("application/json").send(JSON.stringify(restore.read())));
  app.post("/api/restore-set/launch", async (_request, reply) => {
    const ack = await restore.launch();
    reply.code(202);
    return ack;
  });
  app.delete("/api/restore-set", (_request, reply) => {
    restore.discard();
    reply.code(204).send();
  });
}
