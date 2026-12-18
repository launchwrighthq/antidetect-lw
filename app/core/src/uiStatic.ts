// Serve the built UI (app/ui/dist) at the root of the core HTTP address, so the
// installed shell window, which opens the core URL, shows the app. A path that
// names no file gets index.html, the single-page entry. /api stays JSON.

import { readFile, stat } from "node:fs/promises";
import { extname, join, resolve, sep } from "node:path";
import type { FastifyInstance } from "fastify";

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

export function serveUi(app: FastifyInstance, uiDir: string): void {
  const root = resolve(uiDir);
  app.setNotFoundHandler(async (request, reply) => {
    const path = decodeURIComponent(request.url.split("?")[0] ?? "/");
    if (request.method !== "GET" || path.startsWith("/api/")) {
      return reply.code(404).send({ error: `no route ${request.method} ${path}` });
    }
    const candidate = resolve(join(root, path));
    const inside = candidate === root || candidate.startsWith(root + sep);
    const file = inside && (await isFile(candidate)) ? candidate : join(root, "index.html");
    const type = CONTENT_TYPES[extname(file)] ?? "application/octet-stream";
    return reply.type(type).send(await readFile(file));
  });
}
