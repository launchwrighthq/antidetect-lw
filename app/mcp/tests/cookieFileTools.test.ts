// import_cookies, export_cookies and the set_cookies partitionKey of
// cookie-import-export spec 2.4 and 2.11 (R19): the arguments each tool hands
// the cookie file service, its defaults, the profile it resolves, and the
// partitionKey that reaches the engine setCookies call.

import { describe, expect, it } from "vitest";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { CookieExport, CookieExportRequest, CookieImportReport, EngineMethod, EngineParams } from "@antidetect/contracts";
import { sampleDesktopConfig } from "@antidetect/fake-engine";
import { createToolDispatcher, type CookieFileService, type CookieImportInput } from "../src/index.ts";
import { fakeController, resolverFor, singleResolver, type InProcessController } from "./fakeController.ts";

interface ServiceCall {
  method: "importCookies" | "exportCookies";
  profileId: string;
  input: CookieImportInput | CookieExportRequest;
}

const REPORT = { state: "preview", entries: [] } as unknown as CookieImportReport;
const EXPORTED = { text: "# Netscape HTTP Cookie File\n", count: 0, leftOut: { partitioned: 1, unrepresentable: 0 } } as unknown as CookieExport;

function fakeCookieFiles(): CookieFileService & { calls: ServiceCall[] } {
  const calls: ServiceCall[] = [];
  return {
    calls,
    async importCookies(profileId, input) {
      calls.push({ method: "importCookies", profileId, input });
      return REPORT;
    },
    async exportCookies(profileId, input) {
      calls.push({ method: "exportCookies", profileId, input });
      return EXPORTED;
    },
  };
}

function text(result: CallToolResult): string {
  return (result.content as { text: string }[])[0]?.text ?? "";
}

describe("import_cookies and export_cookies", () => {
  it("hands the file text to the service with the defaults auto, merge and no dry run", async () => {
    const service = fakeCookieFiles();
    const dispatcher = createToolDispatcher(singleResolver(fakeController()), { cookieFiles: service });
    const result = await dispatcher.run("import_cookies", { text: "[]" });
    expect(result.structuredContent).toEqual(REPORT);
    expect(service.calls).toEqual([
      { method: "importCookies", profileId: "p1", input: { text: "[]", format: "auto", mode: "merge", dryRun: false } },
    ]);
  });

  it("maps every import argument and resolves the named profile", async () => {
    const service = fakeCookieFiles();
    const resolver = resolverFor([
      { id: "p1", name: "One", controller: fakeController(), focused: true },
      { id: "p2", name: "Two", controller: fakeController() },
    ]);
    const dispatcher = createToolDispatcher(resolver, { cookieFiles: service });
    await dispatcher.run("import_cookies", { text: "x", format: "netscape", mode: "replace", dryRun: true, profile: "Two" });
    expect(service.calls[0]).toEqual({
      method: "importCookies",
      profileId: "p2",
      input: { text: "x", format: "netscape", mode: "replace", dryRun: true },
    });
  });

  it("answers the export text, count and left-out counts", async () => {
    const service = fakeCookieFiles();
    const dispatcher = createToolDispatcher(singleResolver(fakeController()), { cookieFiles: service });
    const result = await dispatcher.run("export_cookies", { format: "netscape", domains: ["example.com"] });
    expect(result.structuredContent).toEqual({ text: EXPORTED.text, count: 0, leftOut: { partitioned: 1, unrepresentable: 0 } });
    expect(service.calls).toEqual([
      { method: "exportCookies", profileId: "p1", input: { format: "netscape", domains: ["example.com"] } },
    ]);
    await dispatcher.run("export_cookies", { format: "json" });
    expect(service.calls[1]?.input).toEqual({ format: "json" });
  });

  it("refuses a bad argument before the service runs", async () => {
    const service = fakeCookieFiles();
    const dispatcher = createToolDispatcher(singleResolver(fakeController()), { cookieFiles: service });
    expect(text(await dispatcher.call("import_cookies", {}))).toContain("text must be a string");
    expect(text(await dispatcher.call("import_cookies", { text: "", mode: "wipe" }))).toContain("mode must be one of merge, replace");
    expect(text(await dispatcher.call("export_cookies", {}))).toContain("format must be one of json, netscape");
    expect(text(await dispatcher.call("export_cookies", { format: "json", domains: "a.com" }))).toContain("domains must be an array of strings");
    expect(service.calls).toEqual([]);
  });

  it("answers a coded error when the server has no cookie service", async () => {
    const result = await createToolDispatcher(singleResolver(fakeController())).call("import_cookies", { text: "[]" });
    expect(result.isError).toBe(true);
    expect(text(result)).toMatch(/^cookie_files_unavailable: /);
  });

  it("needs a launched profile, as every MCP tool", async () => {
    const dispatcher = createToolDispatcher(resolverFor([]), { cookieFiles: fakeCookieFiles() });
    const result = await dispatcher.call("export_cookies", { format: "json" });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain("no launched profile");
  });
});

function recording(controller: InProcessController): InProcessController & { sent: Array<{ method: EngineMethod; params: unknown }> } {
  const sent: Array<{ method: EngineMethod; params: unknown }> = [];
  return {
    ...controller,
    sent,
    call<M extends EngineMethod>(method: M, params: EngineParams<M>) {
      sent.push({ method, params });
      return controller.call(method, params);
    },
  };
}

describe("set_cookies partitionKey", () => {
  const partitioned = {
    name: "chip",
    value: "c1",
    domain: "widget.example",
    path: "/",
    secure: true,
    partitionKey: { topLevelSite: "https://shop.example", hasCrossSiteAncestor: false },
  };

  it("passes the partitionKey to the engine setCookies call", async () => {
    const controller = recording(fakeController());
    await controller.call("launch", { deviceConfig: sampleDesktopConfig(), proxy: null, userDataDir: "/tmp/cookie-partition-profile" });
    const dispatcher = createToolDispatcher(singleResolver(controller));
    await dispatcher.run("set_cookies", { cookies: [partitioned] });
    expect(controller.sent.find((entry) => entry.method === "setCookies")?.params).toEqual({ cookies: [partitioned] });
  });

  it("refuses a partitionKey that is not { topLevelSite: string, hasCrossSiteAncestor: boolean }", async () => {
    const dispatcher = createToolDispatcher(singleResolver(fakeController()));
    const bad = [
      "https://shop.example",
      { topLevelSite: "https://shop.example" },
      { topLevelSite: 1, hasCrossSiteAncestor: false },
      { topLevelSite: "https://shop.example", hasCrossSiteAncestor: "no" },
      { topLevelSite: "https://shop.example", hasCrossSiteAncestor: false, nonce: "x" },
    ];
    for (const partitionKey of bad) {
      const result = await dispatcher.call("set_cookies", { cookies: [{ ...partitioned, partitionKey }] });
      expect(text(result), JSON.stringify(partitionKey)).toContain("cookies[0].partitionKey must be");
    }
  });
});
