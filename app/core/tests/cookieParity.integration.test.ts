// The MCP cookie file tools against the HTTP cookie routes on one core with the
// fake engine (cookie-import-export spec 2.11, D10, R19). One file gives the
// same report through POST /cookies/import and the import_cookies tool, and the
// export_cookies text, count and left-out counts equal the HTTP export. The
// dispatcher gets the core's own session manager and cookie service, as
// buildCore wires them.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CookieExportLeftOut, CookieExportRequest, CookieImportReport } from "@antidetect/contracts";
import { createToolDispatcher, type ToolDispatcher } from "@antidetect/mcp";
import { profileNameReader, sessionResolver, type ProfileSummary } from "../src/index.ts";
import { postJson } from "./support/coreHarness.ts";
import { importFile, rawRequest, startCookieCore, type CookieCore } from "./support/cookieCore.ts";

const LATER = Math.floor(Date.now() / 1000) + 30 * 86400;

const JSON_FILE = JSON.stringify([
  { name: "sid", value: "parity-sid", domain: ".example.com", path: "/", httpOnly: true, secure: true, sameSite: "lax", expirationDate: LATER },
  { name: "pref", value: "dark", domain: "shop.example.com", hostOnly: true, expirationDate: LATER },
  { name: "old", value: "gone", domain: "example.com", expirationDate: 1000 },
  { name: "chip", value: "c1", domain: "widget.example.com", secure: true, expirationDate: LATER, partitionKey: "https://shop.example" },
]);

const NETSCAPE_FILE = [
  "# Netscape HTTP Cookie File",
  `#HttpOnly_.example.org\tTRUE\t/\tTRUE\t${LATER}\tsid\torg-sid`,
  "bad line",
  `www.example.org\tFALSE\t/\tFALSE\t0\tlang\ten`,
  "",
].join("\r\n");

interface HttpExport {
  text: string;
  count: number;
  leftOut: CookieExportLeftOut;
}

describe("cookie file parity of MCP and HTTP", () => {
  let dir: string;
  let core: CookieCore;
  let tools: ToolDispatcher;
  let profileId: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "cookie-parity-"));
    core = await startCookieCore(dir);
    const resolver = sessionResolver({ sessions: core.sessions, profileNames: profileNameReader(core.db), engine: "fake" });
    tools = createToolDispatcher(resolver, { cookieFiles: core.cookies });
    const profile = await postJson<ProfileSummary>(core.base, "/api/profiles", { name: "Parity", deviceProfileId: "dev-desktop" });
    await postJson(core.base, `/api/profiles/${profile.id}/launch`);
    profileId = profile.id;
  });

  afterEach(async () => {
    await core.service.stop();
    await rm(dir, { recursive: true, force: true });
  });

  async function httpImport(text: string, query: string): Promise<CookieImportReport> {
    const answer = await importFile(core, profileId, text, `?${query}`);
    expect(answer.status, answer.body).toBe(200);
    return JSON.parse(answer.body) as CookieImportReport;
  }

  async function httpExport(request: CookieExportRequest): Promise<HttpExport> {
    const answer = await rawRequest(core.port, "POST", `/api/profiles/${profileId}/cookies/export`, {
      headers: { "content-type": "application/json" },
      body: JSON.stringify(request),
    });
    expect(answer.status, answer.body).toBe(200);
    return {
      text: answer.body,
      count: Number(answer.headers["x-cookie-export-count"]),
      leftOut: JSON.parse(String(answer.headers["x-cookie-export-left-out"])) as CookieExportLeftOut,
    };
  }

  async function mcp<T>(name: string, args: Record<string, unknown>): Promise<T> {
    const result = await tools.run(name, { ...args, profile: profileId });
    expect(result.isError, JSON.stringify(result.content)).toBeFalsy();
    return result.structuredContent as T;
  }

  it("gives one dry-run report through HTTP and import_cookies, for JSON and Netscape", async () => {
    for (const [text, format] of [[JSON_FILE, "json"], [NETSCAPE_FILE, "netscape"]] as const) {
      const overHttp = await httpImport(text, "format=auto&mode=merge&dryRun=true");
      const overMcp = await mcp<CookieImportReport>("import_cookies", { text, dryRun: true });
      expect(overMcp).toEqual(overHttp);
      expect(overHttp.state).toBe("preview");
      expect(overHttp.format).toBe(format);
      expect(JSON.stringify(overMcp)).not.toContain("parity-sid");
    }
  });

  it("gives the HTTP export text, count and left-out counts through export_cookies", async () => {
    const applied = await httpImport(JSON_FILE, "mode=replace");
    expect(applied.state).toBe("written");
    expect(await mcp<CookieImportReport>("import_cookies", { text: JSON_FILE, mode: "replace" })).toEqual(applied);
    await httpImport(NETSCAPE_FILE, "format=netscape");

    const requests: CookieExportRequest[] = [{ format: "json" }, { format: "netscape" }, { format: "json", domains: ["example.org"] }];
    for (const request of requests) {
      const overHttp = await httpExport(request);
      const overMcp = await mcp<HttpExport>("export_cookies", { ...request });
      expect(overMcp, JSON.stringify(request)).toEqual(overHttp);
    }
    const netscape = await httpExport({ format: "netscape" });
    expect(netscape.leftOut.partitioned).toBe(1);
    expect(netscape.text.startsWith("# Netscape HTTP Cookie File")).toBe(true);
  });
});
