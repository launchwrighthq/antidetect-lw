import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Fastify from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { serveUi } from "../src/uiStatic.ts";

describe("serveUi", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-ui-"));
    await mkdir(join(dir, "assets"));
    await writeFile(join(dir, "index.html"), "<!doctype html><title>app</title>");
    await writeFile(join(dir, "assets", "main.js"), "console.log(1)");
    await writeFile(join(tmpdir(), "antidetect-ui-outside.txt"), "secret");
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
    await rm(join(tmpdir(), "antidetect-ui-outside.txt"), { force: true });
  });

  function app() {
    const server = Fastify();
    server.get("/api/health", () => ({ status: "ok" }));
    serveUi(server, dir);
    return server;
  }

  it("serves the index at the root and an asset with its type", async () => {
    const root = await app().inject({ method: "GET", url: "/" });
    expect(root.headers["content-type"]).toContain("text/html");
    expect(root.body).toContain("<title>app</title>");

    const asset = await app().inject({ method: "GET", url: "/assets/main.js" });
    expect(asset.headers["content-type"]).toContain("text/javascript");
    expect(asset.body).toBe("console.log(1)");
  });

  it("answers an unknown page path with the index and keeps /api JSON", async () => {
    const page = await app().inject({ method: "GET", url: "/profiles/abc" });
    expect(page.body).toContain("<title>app</title>");

    const health = await app().inject({ method: "GET", url: "/api/health" });
    expect(health.json()).toEqual({ status: "ok" });
    const missing = await app().inject({ method: "GET", url: "/api/nope" });
    expect(missing.statusCode).toBe(404);
  });

  it("never serves a file outside the UI folder", async () => {
    const escape = await app().inject({ method: "GET", url: "/..%2Fantidetect-ui-outside.txt" });
    expect(escape.body).not.toContain("secret");
  });
});
