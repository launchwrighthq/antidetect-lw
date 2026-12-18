// The CDP endpoint routes and guards (automation-port spec 2.4, R1 route part,
// R5, R6). A core over the fake engine listens on port 0; a wrapper gives each
// launch with the switch on a fake Chrome pipe. app.inject drives the checks a
// socket cannot fake; a ws client drives the upgrade, the busy refusal and the
// token lifetime. No log line and no file of the data folder may hold a token.

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import WebSocket from "ws";
import type { FastifyInstance } from "fastify";
import { defaultProfileOptions, type CdpEndpoint } from "@antidetect/contracts";
import { CoreApi, buildHttpApi, redactCdpPath } from "../src/index.ts";
import { postJson, startCoreHarness, type CoreHarness } from "./support/coreHarness.ts";
import { withFakeCdp, type FakeChrome } from "./support/cdpDoubles.ts";

interface LaunchReply {
  cdp: CdpEndpoint | null;
}

function cdpProfile(enabled: boolean) {
  const defaults = defaultProfileOptions();
  return { name: `cdp-${String(enabled)}`, deviceProfileId: "dev-desktop", options: { ...defaults, automation: { ...defaults.automation, cdp: { enabled, humanInput: true } } } };
}

function pathOf(url: string): string {
  return new URL(url).pathname;
}

// Resolves with the HTTP status and body of a refused upgrade, or "open".
function upgrade(url: string, options: WebSocket.ClientOptions = {}): Promise<{ status: number | "open"; body: string; socket?: WebSocket }> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url, options);
    socket.once("open", () => resolve({ status: "open", body: "", socket }));
    socket.once("unexpected-response", (_request, response) => {
      let body = "";
      response.on("data", (chunk: Buffer) => (body += chunk.toString("utf8")));
      response.on("end", () => resolve({ status: response.statusCode ?? 0, body }));
    });
    socket.once("error", (error) => reject(error));
  });
}

function closed(socket: WebSocket): Promise<void> {
  return new Promise((resolve) => {
    if (socket.readyState === WebSocket.CLOSED) resolve();
    else socket.once("close", () => resolve());
  });
}

async function filesUnder(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true, recursive: true });
  return entries.filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name));
}

describe("CDP routes", () => {
  let dir: string;
  let harness: CoreHarness;
  let app: FastifyInstance;
  let port: number;
  let onId: string;
  let offId: string;
  let endpoint: CdpEndpoint;
  const chromes: FakeChrome[] = [];
  const logged: string[] = [];
  const tokens: string[] = [];

  beforeAll(async () => {
    for (const stream of [process.stdout, process.stderr]) {
      const write = stream.write.bind(stream);
      vi.spyOn(stream, "write").mockImplementation(((chunk: unknown, ...rest: unknown[]) => {
        logged.push(String(chunk));
        return (write as (...args: unknown[]) => boolean)(chunk, ...rest);
      }) as typeof stream.write);
    }
    dir = await mkdtemp(join(tmpdir(), "antidetect-cdp-routes-"));
    harness = await startCoreHarness(dir, undefined, { wrapEngineHost: (host) => withFakeCdp(host, chromes) });
    port = harness.addresses.http.port;
    app = buildHttpApi(new CoreApi(harness.context));
    onId = (await postJson<{ id: string }>(harness.base, "/api/profiles", cdpProfile(true))).id;
    offId = (await postJson<{ id: string }>(harness.base, "/api/profiles", cdpProfile(false))).id;
    endpoint = (await postJson<LaunchReply>(harness.base, `/api/profiles/${onId}/launch`)).cdp!;
    tokens.push(endpoint.wsEndpoint.split("/").pop()!);
    await postJson(harness.base, `/api/profiles/${offId}/launch`);
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    await harness?.service.stop();
    vi.restoreAllMocks();
    await rm(dir, { recursive: true, force: true });
  });

  const versionPath = () => `${pathOf(endpoint.httpEndpoint)}/json/version`;
  const inject = (url: string, headers: Record<string, string> = {}, remoteAddress = "127.0.0.1") =>
    app.inject({ method: "GET", url, headers: { host: `127.0.0.1:${port}`, ...headers }, remoteAddress });

  it("answers /json/version with the device Browser and User-Agent", async () => {
    const response = await fetch(`${endpoint.httpEndpoint}/json/version/`);
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, string>;
    expect(body.Browser).toMatch(/^Chrome\/\d+\./u);
    expect(body["User-Agent"]).toContain("Chrome/");
    expect(body["Protocol-Version"]).toBe("1.3");
    expect(body.webSocketDebuggerUrl).toBe(endpoint.wsEndpoint);
  });

  it.each([
    ["a non-loopback peer", {}, "203.0.113.5", 403, "cdp_not_loopback"],
    ["a foreign Host", { host: `evil.test:${4765}` }, "127.0.0.1", 403, "cdp_bad_host"],
    ["an Origin header", { origin: "https://example.com" }, "127.0.0.1", 403, "cdp_origin_refused"],
  ] as const)("refuses %s", async (_name, headers, peer, status, code) => {
    const response = await inject(versionPath(), headers, peer);
    expect(response.statusCode).toBe(status);
    expect(response.json()).toMatchObject({ code });
  });

  it("accepts localhost and [::1] as the Host", async () => {
    for (const host of [`localhost:${port}`, `[::1]:${port}`]) {
      expect((await inject(versionPath(), { host })).statusCode).toBe(200);
    }
  });

  it("answers a wrong token and a profile with the switch off with the same 404 cdp_off", async () => {
    const wrong = await inject(`/cdp/${onId}/not-the-token/json/version`);
    const off = await inject(`/cdp/${offId}/x/json/version`);
    for (const response of [wrong, off]) {
      expect(response.statusCode).toBe(404);
      expect(response.json()).toMatchObject({ code: "cdp_off" });
    }
  });

  it("bridges one WebSocket client, refuses a second with 409 and tracks connected", async () => {
    const first = await upgrade(endpoint.wsEndpoint);
    expect(first.status).toBe("open");
    const socket = first.socket!;
    const reply = new Promise<Record<string, unknown>>((resolve) => socket.once("message", (data) => resolve(JSON.parse(String(data)))));
    socket.send(JSON.stringify({ id: 1, method: "Browser.getVersion" }));
    expect(await reply).toEqual({ id: 1, result: {} });

    const second = await upgrade(endpoint.wsEndpoint);
    expect(second.status).toBe(409);
    expect(JSON.parse(second.body)).toMatchObject({ code: "cdp_busy" });

    const listed = (await (await fetch(`${harness.base}/api/profiles/${onId}`)).json()) as { cdp: unknown };
    expect(listed.cdp).toEqual({ ...endpoint, connected: true });

    socket.close();
    await closed(socket);
    await harness.sessions.get(onId)!.cdp!.bridge.whenReset();
    expect(harness.sessions.get(onId)!.cdp!.endpoint().connected).toBe(false);
  });

  it("refuses an upgrade with an Origin header", async () => {
    const refused = await upgrade(endpoint.wsEndpoint, { origin: "https://example.com" });
    expect(refused.status).toBe(403);
    expect(JSON.parse(refused.body)).toMatchObject({ code: "cdp_origin_refused" });
  });

  it("ends the token with the launch: the old URL gets 404 after a stop and a relaunch", async () => {
    const old = endpoint;
    await postJson(harness.base, `/api/profiles/${onId}/stop`);
    expect((await upgrade(old.wsEndpoint)).status).toBe(404);
    endpoint = (await postJson<LaunchReply>(harness.base, `/api/profiles/${onId}/launch`)).cdp!;
    tokens.push(endpoint.wsEndpoint.split("/").pop()!);
    expect(endpoint.wsEndpoint).not.toBe(old.wsEndpoint);
    const refused = await upgrade(old.wsEndpoint);
    expect(refused.status).toBe(404);
    expect(JSON.parse(refused.body)).toMatchObject({ code: "cdp_off" });
    expect((await upgrade(endpoint.wsEndpoint)).status).toBe("open");
  });

  it("names the endpoint without its token in a log path", () => {
    expect(redactCdpPath(`/cdp/p1/${tokens[0]}/json/version`)).toBe("/cdp/p1/<redacted>/json/version");
    expect(redactCdpPath("/api/profiles")).toBe("/api/profiles");
  });

  it("writes no token to a log line or to a file of the data folder", async () => {
    expect(tokens).toHaveLength(2);
    const output = logged.join("");
    for (const token of tokens) expect(output).not.toContain(token);
    for (const file of await filesUnder(dir)) {
      // The fake engine can remove a file between the listing and the read.
      const content = await readFile(file).catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return Buffer.alloc(0);
        throw error;
      });
      for (const token of tokens) expect(content.includes(token), file).toBe(false);
    }
  });
});
