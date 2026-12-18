// The cookie HTTP routes (cookie spec 2.8 to 2.10): the limits with nothing
// written (R12), the dry run (R16), the export answer and its 409 (R17), and
// the local Host check with POST-only export (R18).

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { COOKIE_FILE_MAX_BYTES, type CookieExportLeftOut, type CookieImportReport } from "@antidetect/contracts";
import { importFile, importRows, rawRequest, startCookieCore, type CookieCore } from "./support/cookieCore.ts";
import { jsonFile, manyCookies } from "./support/cookieFiles.ts";

const TIMEOUT = 60_000;

describe("cookie routes", () => {
  let dir: string;
  let core: CookieCore;

  async function profile(name = "Routes", launch = false): Promise<string> {
    const created = await core.profiles.create({ name, deviceProfileId: "dev-desktop" });
    if (launch) await core.sessions.launch(created.id);
    return created.id;
  }

  async function jar(id: string): Promise<string[]> {
    return (await core.sessions.get(id)!.automation.getCookies()).map((cookie) => cookie.name).sort();
  }

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-cookie-routes-"));
    core = await startCookieCore(dir);
  });

  afterEach(async () => {
    await core.service.stop();
    await rm(dir, { recursive: true, force: true });
  });

  describe("limits (R12)", () => {
    it("answers 413 cookie_file_too_large for 4 MiB plus 1 byte and writes nothing", { timeout: TIMEOUT }, async () => {
      const id = await profile("Big", true);
      const body = Buffer.alloc(COOKIE_FILE_MAX_BYTES + 1, 0x20);
      const answer = await importFile(core, id, body.toString("utf8"));
      expect(answer.status).toBe(413);
      expect(JSON.parse(answer.body)).toMatchObject({ code: "cookie_file_too_large" });
      expect(await jar(id)).toEqual([]);
      expect(importRows(core, id)).toEqual([]);
    });

    it("accepts a file of exactly 4 MiB past the body limit", { timeout: TIMEOUT }, async () => {
      const id = await profile("Edge", true);
      const file = jsonFile([{ name: "a", domain: "shop.example", days: 30 }]);
      const answer = await importFile(core, id, file.padEnd(COOKIE_FILE_MAX_BYTES, " "), "?dryRun=true");
      expect(answer.status, answer.body).toBe(200);
    });

    it("answers 422 too_many_cookies for 3,301 entries and writes nothing", { timeout: TIMEOUT }, async () => {
      const id = await profile("Many", true);
      const answer = await importFile(core, id, jsonFile(manyCookies(3301, "shop.example")));
      expect(answer.status).toBe(422);
      expect(JSON.parse(answer.body)).toMatchObject({ code: "too_many_cookies" });
      expect(await jar(id)).toEqual([]);
      expect(importRows(core, id)).toEqual([]);
    });

    it("skips a cookie over the size limits as too_large", { timeout: TIMEOUT }, async () => {
      const id = await profile("Large", true);
      const answer = await importFile(
        core,
        id,
        jsonFile([
          { name: "huge", domain: "shop.example", value: "v".repeat(4096), days: 30 },
          { name: "deep", domain: "shop.example", path: `/${"p".repeat(1024)}`, days: 30 },
          { name: "fine", domain: "shop.example", days: 30 },
        ]),
      );
      const report = JSON.parse(answer.body) as CookieImportReport;
      expect(report.entries.map((entry) => [entry.name, entry.status, entry.reason])).toEqual([
        ["huge", "skipped", "too_large"],
        ["deep", "skipped", "too_large"],
        ["fine", "written", undefined],
      ]);
      expect(await jar(id)).toEqual(["fine"]);
    });

    it("answers 400 invalid_cookie_file with the position of the first error", { timeout: TIMEOUT }, async () => {
      const id = await profile();
      const answer = await importFile(core, id, '[{"name": "a", ');
      expect(answer.status).toBe(400);
      const body = JSON.parse(answer.body) as { code: string; message: string; position?: string };
      expect(body.code).toBe("invalid_cookie_file");
      expect(body.position).toBeTruthy();
    });
  });

  it("a dry run writes nothing and stores nothing (R16)", { timeout: TIMEOUT }, async () => {
    const running = await profile("Running", true);
    const stopped = await profile("Stopped");
    const file = jsonFile([{ name: "a", domain: "shop.example", days: 30 }, { name: "b", domain: "shop.example", days: -1 }]);
    for (const id of [running, stopped]) {
      const answer = await importFile(core, id, file, "?dryRun=true&mode=replace");
      const report = JSON.parse(answer.body) as CookieImportReport;
      expect(report.state).toBe("preview");
      expect(report.entries.map((entry) => entry.status)).toEqual(["ready", "skipped"]);
      expect(importRows(core, id)).toEqual([]);
    }
    expect(await jar(running)).toEqual([]);
    expect(core.store.pending(stopped)).toBeNull();
  });

  it("answers 404 for an unknown profile", { timeout: TIMEOUT }, async () => {
    const answer = await importFile(core, "no-such-profile", jsonFile([{ name: "a", domain: "shop.example" }]));
    expect(answer.status).toBe(404);
    expect(JSON.parse(answer.body)).toMatchObject({ code: "no_such_profile" });
  });

  it("refuses an unknown mode with 400", { timeout: TIMEOUT }, async () => {
    const id = await profile();
    const answer = await importFile(core, id, jsonFile([]), "?mode=overwrite");
    expect(answer.status).toBe(400);
    expect(JSON.parse(answer.body)).toMatchObject({ code: "invalid_cookie_request" });
  });

  describe("export (R17)", () => {
    it("answers the file with no-store, an attachment name and the left-out counts", { timeout: TIMEOUT }, async () => {
      const id = (await core.profiles.create({ name: "Shop / Main: 1", deviceProfileId: "dev-desktop" })).id;
      await core.sessions.launch(id);
      await importFile(
        core,
        id,
        jsonFile([
          { name: "plain", domain: "shop.example", days: 30 },
          { name: "chips", domain: "shop.example", secure: true, sameSite: "no_restriction", days: 30, partitionKey: { topLevelSite: "https://top.example", hasCrossSiteAncestor: false } },
          { name: "other", domain: "other.example", days: 30 },
        ]),
      );
      const today = new Date().toISOString().slice(0, 10);
      const json = await rawRequest(core.port, "POST", `/api/profiles/${id}/cookies/export`, {
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ format: "json", domains: ["shop.example"] }),
      });
      expect(json.status, json.body).toBe(200);
      expect(json.headers["content-type"]).toMatch(/^application\/json(; charset=utf-8)?$/);
      expect(json.headers["cache-control"]).toBe("no-store");
      expect(json.headers["content-disposition"]).toBe(`attachment; filename="Shop-Main-1-cookies-${today}.json"`);
      expect(json.headers["x-cookie-export-count"]).toBe("2");
      expect((JSON.parse(json.body) as { name: string }[]).map((cookie) => cookie.name).sort()).toEqual(["chips", "plain"]);

      const netscape = await rawRequest(core.port, "POST", `/api/profiles/${id}/cookies/export`, {
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ format: "netscape" }),
      });
      expect(netscape.status).toBe(200);
      expect(netscape.headers["content-type"]).toBe("text/plain; charset=utf-8");
      expect(netscape.headers["content-disposition"]).toBe(`attachment; filename="Shop-Main-1-cookies-${today}.txt"`);
      const leftOut = JSON.parse(String(netscape.headers["x-cookie-export-left-out"])) as CookieExportLeftOut;
      expect(leftOut.partitioned).toBe(1);
      expect(netscape.headers["x-cookie-export-count"]).toBe("2");
      expect(netscape.body.startsWith("# Netscape HTTP Cookie File")).toBe(true);
    });

    it("answers 200 with an empty file and a count of 0 when no cookie matches", { timeout: TIMEOUT }, async () => {
      const id = await profile("Empty", true);
      const answer = await rawRequest(core.port, "POST", `/api/profiles/${id}/cookies/export`, {
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ format: "json", domains: ["none.example"] }),
      });
      expect(answer.status).toBe(200);
      expect(answer.headers["x-cookie-export-count"]).toBe("0");
      expect(JSON.parse(answer.body)).toEqual([]);
    });

    it("answers 409 not_launched for a stopped profile", { timeout: TIMEOUT }, async () => {
      const id = await profile();
      const answer = await rawRequest(core.port, "POST", `/api/profiles/${id}/cookies/export`, {
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ format: "json" }),
      });
      expect(answer.status).toBe(409);
      expect(JSON.parse(answer.body)).toEqual({ code: "not_launched", message: "start the profile to export its cookies" });
    });
  });

  describe("local Host only (R18)", () => {
    const routes = (id: string): [string, string, string | undefined][] => [
      ["POST", `/api/profiles/${id}/cookies/import`, jsonFile([{ name: "a", domain: "shop.example", days: 30 }])],
      ["POST", `/api/profiles/${id}/cookies/export`, JSON.stringify({ format: "json" })],
      ["GET", `/api/profiles/${id}/cookies`, undefined],
      ["DELETE", `/api/profiles/${id}/cookies/import/pending`, undefined],
    ];

    it("answers 403 forbidden_host to a foreign Host on every cookie route", { timeout: TIMEOUT }, async () => {
      const id = await profile("Host", true);
      for (const [method, path, body] of routes(id)) {
        const answer = await rawRequest(core.port, method, path, {
          headers: {
            host: `evil.example:${core.port}`,
            ...(body === undefined ? {} : { "content-type": path.endsWith("import") ? "application/octet-stream" : "application/json" }),
          },
          ...(body === undefined ? {} : { body }),
        });
        expect(answer.status, `${method} ${path}`).toBe(403);
        expect(JSON.parse(answer.body)).toMatchObject({ code: "forbidden_host" });
      }
      expect(await jar(id)).toEqual([]);
    });

    it("answers 403 to a local name on another port", { timeout: TIMEOUT }, async () => {
      const id = await profile();
      const answer = await rawRequest(core.port, "GET", `/api/profiles/${id}/cookies`, { headers: { host: `127.0.0.1:${core.port + 1}` } });
      expect(answer.status).toBe(403);
    });

    it.each(["127.0.0.1", "localhost", "[::1]"])("accepts Host %s with the core port", { timeout: TIMEOUT }, async (name) => {
      const id = await profile();
      const answer = await rawRequest(core.port, "GET", `/api/profiles/${id}/cookies`, { headers: { host: `${name}:${core.port}` } });
      expect(answer.status).toBe(200);
    });

    it("does not serve export over GET", { timeout: TIMEOUT }, async () => {
      const id = await profile("Get", true);
      const answer = await rawRequest(core.port, "GET", `/api/profiles/${id}/cookies/export`);
      expect(answer.status).toBe(404);
    });
  });
});
