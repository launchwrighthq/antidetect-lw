import { afterEach, describe, expect, it } from "vitest";
import { request as httpRequest } from "node:http";
import type { Socket } from "node:net";
import type { ProxyConfig } from "@antidetect/contracts";
import { createHttpProxyChecker, relayRequired, startProxyRelay, type ProxyRelay } from "../src/index.ts";
import { startMockHttpServer, type MockHttpServer } from "./support/mockHttpServer.ts";
import { ORIGIN_HOST, startFakeHttpProxy, startFakeSocks5, type FakeUpstream } from "./support/fakeUpstreams.ts";

const USER = "relay-user";
const PASS = "relay-pass";

let origin: MockHttpServer;
const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()!();
});

async function startOrigin(): Promise<number> {
  origin = await startMockHttpServer((request) => {
    if (request.path === "/hello") return { status: 200, json: { hello: "world" } };
    if (request.path === "/ip") return { status: 200, json: { ip: "203.0.113.9" } };
    if (request.path === "/geo/203.0.113.9") return { status: 200, json: { country: "NL", timezone: "Europe/Amsterdam" } };
    return undefined;
  });
  cleanups.push(() => origin.stop());
  return Number(new URL(origin.baseUrl).port);
}

async function upstream(kind: "HTTP" | "SOCKS5"): Promise<FakeUpstream> {
  const fake = kind === "HTTP" ? await startFakeHttpProxy(USER, PASS) : await startFakeSocks5(USER, PASS);
  cleanups.push(() => fake.stop());
  return fake;
}

async function relayFor(config: ProxyConfig, errors: string[] = []): Promise<ProxyRelay> {
  const relay = await startProxyRelay(config, { onUpstreamError: (error) => errors.push(error.message) });
  cleanups.push(() => relay.close());
  return relay;
}

// Open a CONNECT tunnel through the relay, then send a plain GET inside it.
function getThroughConnect(relay: ProxyRelay, originPort: number): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const authority = `${ORIGIN_HOST}:${originPort}`;
    const connectRequest = httpRequest({
      host: relay.endpoint.host,
      port: relay.endpoint.port,
      method: "CONNECT",
      path: authority,
    });
    connectRequest.on("connect", (response, socket: Socket, head: Buffer) => {
      if (response.statusCode !== 200) {
        let body = head.toString();
        socket.on("data", (chunk: Buffer) => (body += chunk.toString()));
        socket.on("end", () => resolve({ status: response.statusCode ?? 0, body }));
        return;
      }
      let raw = "";
      socket.on("data", (chunk: Buffer) => (raw += chunk.toString()));
      socket.on("end", () => {
        const [head = "", body = ""] = raw.split("\r\n\r\n");
        resolve({ status: Number(head.split(" ")[1]), body });
      });
      socket.write(`GET /hello HTTP/1.0\r\nHost: ${authority}\r\nConnection: close\r\n\r\n`);
    });
    connectRequest.on("error", reject);
    connectRequest.end();
  });
}

// Send a plain proxy request in absolute form, the way Chrome sends http:// URLs.
function plainGet(relay: ProxyRelay, originPort: number): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const outgoing = httpRequest(
      {
        host: relay.endpoint.host,
        port: relay.endpoint.port,
        path: `http://${ORIGIN_HOST}:${originPort}/hello`,
        headers: { host: `${ORIGIN_HOST}:${originPort}` },
      },
      (response) => {
        let body = "";
        response.on("data", (chunk: Buffer) => (body += chunk.toString()));
        response.on("end", () => resolve({ status: response.statusCode ?? 0, body }));
      },
    );
    outgoing.on("error", reject);
    outgoing.end();
  });
}

describe("relayRequired", () => {
  it("needs the relay only for an HTTP, HTTPS or SOCKS5 proxy with a username", () => {
    expect(relayRequired({ type: "HTTP", host: "h", port: 1, username: "u", password: "p" })).toBe(true);
    expect(relayRequired({ type: "SOCKS5", host: "h", port: 1, username: "u" })).toBe(true);
    expect(relayRequired({ type: "HTTPS", host: "h", port: 1 })).toBe(false);
    expect(relayRequired({ type: "SSH", host: "h", port: 22, username: "u" })).toBe(false);
  });
});

describe.each(["HTTP", "SOCKS5"] as const)("relay over an authenticated %s upstream", (kind) => {
  it("binds 127.0.0.1 and offers itself as a plain HTTP proxy with no credentials", async () => {
    const fake = await upstream(kind);
    const relay = await relayFor({ type: kind, host: "127.0.0.1", port: fake.port, username: USER, password: PASS });
    expect(relay.endpoint.host).toBe("127.0.0.1");
    expect(relay.endpoint.port).toBeGreaterThan(0);
    expect(relay.proxy).toEqual({ type: "HTTP", host: "127.0.0.1", port: relay.endpoint.port });
  });

  it("carries a CONNECT tunnel with the credentials and the hostname", async () => {
    const originPort = await startOrigin();
    const fake = await upstream(kind);
    const relay = await relayFor({ type: kind, host: "127.0.0.1", port: fake.port, username: USER, password: PASS });

    const reply = await getThroughConnect(relay, originPort);
    expect(reply.status).toBe(200);
    expect(JSON.parse(reply.body)).toEqual({ hello: "world" });
    const event = fake.events.at(-1)!;
    expect(event.authorized).toBe(true);
    expect(event.target).toBe(`${ORIGIN_HOST}:${originPort}`);
    if (kind === "SOCKS5") expect(event.addressType).toBe(3);
    else expect(event.kind).toBe("CONNECT");
  });

  it("forwards a plain GET with the credentials", async () => {
    const originPort = await startOrigin();
    const fake = await upstream(kind);
    const relay = await relayFor({ type: kind, host: "127.0.0.1", port: fake.port, username: USER, password: PASS });

    const reply = await plainGet(relay, originPort);
    expect(reply.status).toBe(200);
    expect(JSON.parse(reply.body)).toEqual({ hello: "world" });
    expect(fake.events.at(-1)!.authorized).toBe(true);
    expect(origin.requests.at(-1)!.headers["proxy-authorization"]).toBeUndefined();
  });

  it("answers an empty 502 on wrong credentials and reports a reason that never names them", async () => {
    const originPort = await startOrigin();
    const fake = await upstream(kind);
    const errors: string[] = [];
    const relay = await relayFor(
      { type: kind, host: "127.0.0.1", port: fake.port, username: USER, password: "wrong-pass" },
      errors,
    );

    const tunnel = await getThroughConnect(relay, originPort);
    expect(tunnel).toEqual({ status: 502, body: "" });
    const plain = await plainGet(relay, originPort);
    expect(plain).toEqual({ status: 502, body: "" });

    expect(errors.length).toBe(2);
    for (const message of errors) {
      expect(message).toContain("rejected the credentials");
      expect(message).not.toContain(USER);
      expect(message).not.toContain("wrong-pass");
    }
  });

  it("closes its listener on close", async () => {
    const fake = await upstream(kind);
    const relay = await startProxyRelay({ type: kind, host: "127.0.0.1", port: fake.port, username: USER, password: PASS });
    await relay.close();
    await expect(plainGet(relay, 1)).rejects.toThrow(/ECONNREFUSED/);
  });
});

describe("the HTTP proxy check through the relay", () => {
  it("reads the exit IP and geo through an authenticated upstream", async () => {
    const originPort = await startOrigin();
    const fake = await upstream("HTTP");
    const checker = createHttpProxyChecker({
      exitIpEchoUrl: `http://${ORIGIN_HOST}:${originPort}/ip`,
      geoBaseUrl: `http://${ORIGIN_HOST}:${originPort}/geo`,
    });

    const result = await checker.check({ type: "HTTP", host: "127.0.0.1", port: fake.port, username: USER, password: PASS });
    expect(result).toMatchObject({ reachable: true, exitIp: "203.0.113.9", country: "NL", timezone: "Europe/Amsterdam" });
    expect(fake.events.every((event) => event.authorized)).toBe(true);
  });

  it("reports the upstream reason when the credentials are wrong", async () => {
    const originPort = await startOrigin();
    const fake = await upstream("SOCKS5");
    const checker = createHttpProxyChecker({
      exitIpEchoUrl: `http://${ORIGIN_HOST}:${originPort}/ip`,
      geoBaseUrl: `http://${ORIGIN_HOST}:${originPort}/geo`,
    });

    const result = await checker.check({ type: "SOCKS5", host: "127.0.0.1", port: fake.port, username: USER, password: "nope" });
    expect(result.reachable).toBe(false);
    expect(result.error).toMatch(/SOCKS5 proxy 127\.0\.0\.1:\d+ rejected the credentials/);
  });
});
