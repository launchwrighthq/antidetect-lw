// The store routes of extensions-marketplace spec 2.3 to 2.5. Each route parses its input and
// calls the store catalog. A store failure answers the code and status of spec 2.9.

import type { FastifyInstance } from "fastify";
import { notFound } from "../errors.ts";
import type { StoreCatalog } from "./storeCatalog.ts";
import { storeFailure } from "./storeHttpErrors.ts";
import { isStoreIconFailure } from "./storeIconCache.ts";

const ICON_CACHE_CONTROL = "max-age=86400";

export function registerStoreRoutes(app: FastifyInstance, catalog: () => StoreCatalog): void {
  void app.register(async (scope) => {
    // A throw here goes on to the error handler of the root scope.
    scope.setErrorHandler((error, request) => {
      throw storeFailure(error, `${request.method} ${request.url}`);
    });

    scope.get("/api/store/popular", () => catalog().popular());
    scope.get("/api/store/search", (request) => catalog().search((request.query as { q?: string }).q ?? ""));
    scope.get("/api/store/icon/:id", async (request, reply) => {
      const { id } = request.params as { id: string };
      try {
        const icon = await catalog().icon(id);
        reply.header("content-type", icon.contentType).header("cache-control", ICON_CACHE_CONTROL);
        return await reply.send(icon.bytes);
      } catch (error) {
        if (!isStoreIconFailure(error)) throw error;
        process.stderr.write(`GET ${request.url} has no icon: ${(error as Error).message}\n`);
        throw notFound(`no store icon for extension ${id}`);
      }
    });
  });
}
