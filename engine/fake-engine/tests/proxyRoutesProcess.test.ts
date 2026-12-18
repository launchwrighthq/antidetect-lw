// The proxy routes of the fake engine process: the switches of main.ts, the
// test-only requests of client.ts, and real sockets to fake relays.

import { spawn, type ChildProcess } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PROXY_ROUTES_SWITCH, UNKNOWN_METHOD_CODE, type ProxyRouteTable } from "@antidetect/contracts";
import { connectEngineClient, fakeProxyRouteOf, fakeProxyRoutes, fakeTabFetch, fakeTabProxyMenu, type EngineClient } from "../src/client.ts";
import { NO_PROXY_ROUTES_SWITCH } from "../src/proxyRoutes.ts";
import { RESTORE_TABS_SWITCH } from "../src/restoredTabs.ts";
import { sampleDesktopConfig } from "../src/sampleDeviceConfig.ts";

const MAIN = fileURLToPath(new URL("../src/main.ts", import.meta.url));
const TSX = fileURLToPath(new URL("../node_modules/.bin/tsx", import.meta.url));

let dir: string;
let socket: string;
const children: ChildProcess[] = [];
const servers: http.Server[] = [];
const clients: EngineClient[] = [];

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "fake-engine-proxy-"));
  socket = join(dir, "engine.sock");
});

afterEach(async () => {
  for (const client of clients.splice(0)) await client.close();
  for (const child of children.splice(0)) child.kill("SIGTERM");
  for (const server of servers.splice(0)) server.close();
  await rm(dir, { recursive: true, force: true });
});

async function jsonFile(name: string, content: unknown): Promise<string> {
  const path = join(dir, name);
  await writeFile(path, typeof content === "string" ? content : JSON.stringify(content));
  return path;
}

// Resolves when the engine listens, and rejects with its stderr when it exits.
async function start(switches: string[]): Promise<EngineClient> {
  const child = spawn(TSX, [MAIN, "--socket", socket, ...switches], { stdio: ["ignore", "pipe", "pipe"] });
  children.push(child);
  await new Promise<void>((resolve, reject) => {
    let stderr = "";
    child.stderr?.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
    child.stdout?.on("data", (chunk: Buffer) => {
      if (chunk.toString().includes("listening")) resolve();
    });
    child.on("close", (code) => reject(new Error(`exit ${code}: ${stderr}`)));
  });
  const client = await connectEngineClient(socket);
  clients.push(client);
  await client.call("launch", { deviceConfig: sampleDesktopConfig(), proxy: null, userDataDir: join(dir, "profile") });
  return client;
}

// A relay that logs each target and answers with its own name.
async function relay(name: string): Promise<{ port: number; targets: string[]; server: http.Server }> {
  const targets: string[] = [];
  const server = http.createServer((request, response) => {
    targets.push(request.url ?? "");
    response.end(name);
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { port: (server.address() as AddressInfo).port, targets, server };
}

describe("the routes switch", () => {
  it("is in force for the first request of a restored tab", async () => {
    const table: ProxyRouteTable = { routes: [{ rule: "r-tab", port: 4101 }], domains: [] };
    const routes = await jsonFile("routes.json", table);
    const tabs = await jsonFile("tabs.json", [{ url: "https://example.com/mail", proxyRule: "r-tab" }]);
    const client = await start([`${PROXY_ROUTES_SWITCH}=${routes}`, `${RESTORE_TABS_SWITCH}=${tabs}`]);
    const { tabs: open } = await client.call("listTabs", {});
    expect(open).toMatchObject([{ url: "https://example.com/mail", proxyRule: "r-tab" }]);
    expect(await fakeProxyRoutes(socket)).toEqual({
      switchPath: routes,
      tables: [table],
      table,
      tabRules: { "tab-1": "r-tab" },
      requests: [{ seq: 1, tab: "tab-1", url: "https://example.com/mail", resourceType: "document", rule: "r-tab", port: 4101 }],
    });
  }, 30_000);

  it("stops the start for a file that is missing or does not parse", async () => {
    await expect(start([`${PROXY_ROUTES_SWITCH}=${join(dir, "absent.json")}`])).rejects.toThrow(/exit 1: .*cannot read the proxy routes/);
    const bad = await jsonFile("bad.json", "{ not json");
    await expect(start([`${PROXY_ROUTES_SWITCH}=${bad}`])).rejects.toThrow(/exit 1: .*cannot read the proxy routes/);
  }, 30_000);

  it("is ignored with the flag of an engine before the spec", async () => {
    const client = await start([`${PROXY_ROUTES_SWITCH}=${join(dir, "absent.json")}`, NO_PROXY_ROUTES_SWITCH]);
    const calls = [
      client.call("setProxyRoutes", { routes: [], domains: [] }),
      client.call("setTabProxy", { tab: "tab-1", rule: null }),
      client.call("readTabProxyRequests", {}),
    ];
    for (const call of calls) await expect(call).rejects.toMatchObject({ code: UNKNOWN_METHOD_CODE });
  }, 30_000);
});

describe("real requests on a route", () => {
  it("reach only the relay of their rule, and nothing else when it is down", async () => {
    const [tabRelay, siteRelay] = [await relay("tab"), await relay("site")];
    const client = await start([]);
    await client.call("setProxyRoutes", {
      routes: [{ rule: "r-tab", port: tabRelay.port }, { rule: "r-site", port: siteRelay.port }],
      domains: [{ domain: "site.example.com", rule: "r-site" }],
    });
    const { tab } = await client.call("newTab", { proxyRule: "r-tab" });
    expect(await fakeTabFetch(socket, tab.id, "http://a.site.example.com/x")).toMatchObject({ rule: "r-site", status: 200, body: "site" });
    expect(await fakeTabFetch(socket, tab.id, "http://example.com/y")).toMatchObject({ rule: "r-tab", status: 200, body: "tab" });
    expect(await fakeTabFetch(socket, "tab-1", "http://example.com/z")).toEqual({ rule: null, port: null });

    await new Promise<void>((resolve) => tabRelay.server.close(() => resolve()));
    const refused = await fakeTabFetch(socket, tab.id, "http://example.com/again");
    expect(refused).toMatchObject({ rule: "r-tab", netError: expect.stringContaining("ERR_PROXY_CONNECTION_FAILED") });
    expect(refused).not.toHaveProperty("status");
    expect(tabRelay.targets).toEqual(["http://example.com/y"]);
    expect(siteRelay.targets).toEqual(["http://a.site.example.com/x"]);
    expect(await fakeProxyRouteOf(socket, tab.id, "https://example.com/")).toEqual({ rule: "r-tab", port: tabRelay.port });
  }, 30_000);

  it("delivers a tab menu click over the socket", async () => {
    const client = await start([]);
    const waiting = client.call("readTabProxyRequests", { waitMs: 20_000 });
    await fakeTabProxyMenu(socket, "tab-1", "token-7");
    expect((await waiting).events).toMatchObject([{ seq: 1, tab: "tab-1", activationToken: "token-7" }]);
    await expect(fakeTabProxyMenu(socket, "tab-9")).rejects.toMatchObject({ code: "no_such_tab" });
  }, 30_000);
});
