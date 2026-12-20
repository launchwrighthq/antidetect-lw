import { afterEach, describe, expect, it } from "vitest";
import { createServer } from "node:net";
import { once } from "node:events";
import type { ProxyConfig } from "@antidetect/contracts";
import {
  createDnsProbe,
  createExitIpReader,
  createIpGeoLookup,
  createJsonHttpClient,
  createProxyChecker,
  createRelayedProxyChecker,
  proxyDispatcher,
  UpstreamProxyError,
  type ProxyChecker,
  type ProxyCheckResult,
  type ProxyRelay,
  type ProxyRelayOptions,
} from "../src/index.ts";
import { startMockHttpServer, type MockHttpServer, type RecordedRequest } from "./support/mockHttpServer.ts";

const servers: MockHttpServer[] = [];
const PROXY: ProxyConfig = { type: "HTTP", host: "proxy.example", port: 8080 };

afterEach(async () => {
  while (servers.length > 0) {
    const server = servers.pop();
    if (server) await server.stop();
  }
});

function geoRouter(request: RecordedRequest) {
  if (request.path === "/ip") return { status: 200, json: { ip: "203.0.113.7" } };
  if (request.path === "/geo/203.0.113.7") {
    return { status: 200, json: { countryCode: "US", timezone: "America/New_York" } };
  }
  return undefined;
}

async function checkerFor(server: MockHttpServer) {
  const http = createJsonHttpClient();
  return createProxyChecker({
    exitIp: createExitIpReader({ echoUrl: `${server.baseUrl}/ip`, http }),
    geo: createIpGeoLookup({ baseUrl: `${server.baseUrl}/geo`, http }),
    dispatcherFor: () => undefined,
  });
}

async function startServer(router: Parameters<typeof startMockHttpServer>[0]): Promise<MockHttpServer> {
  const server = await startMockHttpServer(router);
  servers.push(server);
  return server;
}

describe("proxy check", () => {
  it("reads the exit IP and the geo, and reports no mismatch when timezones agree", async () => {
    const server = await startServer(geoRouter);
    const checker = await checkerFor(server);
    const result = await checker.check(PROXY, "America/New_York");
    expect(result.reachable).toBe(true);
    expect(result.exitIp).toBe("203.0.113.7");
    expect(result.country).toBe("US");
    expect(result.timezone).toBe("America/New_York");
    expect(result.timezoneMismatch).toBe(false);
  });

  it("times the round trip and reports WebRTC exit-only on a reachable proxy", async () => {
    const server = await startServer(geoRouter);
    const checker = await checkerFor(server);
    const result = await checker.check(PROXY, "America/New_York");
    expect(typeof result.latencyMs).toBe("number");
    expect(result.latencyMs).toBeGreaterThanOrEqual(0);
    expect(result.webrtcExitOnly).toBe(true);
  });

  it("proves DNS at the proxy only when a hostname resolves through it", async () => {
    const server = await startServer(geoRouter);
    const http = createJsonHttpClient();
    const withoutDns = createProxyChecker({
      exitIp: createExitIpReader({ echoUrl: `${server.baseUrl}/ip`, http }),
      geo: createIpGeoLookup({ baseUrl: `${server.baseUrl}/geo`, http }),
      dispatcherFor: () => undefined,
    });
    expect((await withoutDns.check(PROXY)).dnsThroughProxy).toBe(false);

    const withDns = createProxyChecker({
      exitIp: createExitIpReader({ echoUrl: `${server.baseUrl}/ip`, http }),
      geo: createIpGeoLookup({ baseUrl: `${server.baseUrl}/geo`, http }),
      dispatcherFor: () => undefined,
      dns: createDnsProbe({ hostUrl: `${server.baseUrl}/ip`, http }),
    });
    expect((await withDns.check(PROXY)).dnsThroughProxy).toBe(true);
  });

  it("reports a mismatch when the profile timezone differs from the exit geo", async () => {
    const server = await startServer(geoRouter);
    const checker = await checkerFor(server);
    const result = await checker.check(PROXY, "Europe/London");
    expect(result.timezoneMismatch).toBe(true);
    expect(result.timezone).toBe("America/New_York");
  });

  it("does not flag a mismatch when the profile sets no timezone", async () => {
    const server = await startServer(geoRouter);
    const checker = await checkerFor(server);
    const result = await checker.check(PROXY);
    expect(result.timezoneMismatch).toBe(false);
    expect(result.reachable).toBe(true);
  });

  it("reports unreachable with a reason when the exit-IP read fails", async () => {
    const server = await startServer(() => ({ status: 500, json: { error: "down" } }));
    const checker = await checkerFor(server);
    const result = await checker.check(PROXY, "America/New_York");
    expect(result.reachable).toBe(false);
    expect(result.timezoneMismatch).toBe(false);
    expect(result.error).toMatch(/status 500/);
  });

  it("reports unreachable with the dispatcher error when the proxy cannot be built", async () => {
    const server = await startServer(geoRouter);
    const http = createJsonHttpClient();
    const checker = createProxyChecker({
      exitIp: createExitIpReader({ echoUrl: `${server.baseUrl}/ip`, http }),
      geo: createIpGeoLookup({ baseUrl: `${server.baseUrl}/geo`, http }),
      dispatcherFor: () => {
        throw new Error("WireGuard carries traffic through the bound tunnel, not an HTTP dispatcher");
      },
    });
    const result = await checker.check({ type: "WIREGUARD", host: "wg.example", port: 51820 });
    expect(result.reachable).toBe(false);
    expect(result.error).toMatch(/bound tunnel/);
  });

  it("keeps the exit IP but no geo when the geo lookup fails", async () => {
    const server = await startServer((request) =>
      request.path === "/ip" ? { status: 200, json: { ip: "203.0.113.7" } } : { status: 502, json: {} },
    );
    const checker = await checkerFor(server);
    const result = await checker.check(PROXY, "America/New_York");
    expect(result.reachable).toBe(true);
    expect(result.exitIp).toBe("203.0.113.7");
    expect(result.country).toBeUndefined();
    expect(result.timezoneMismatch).toBe(false);
    expect(result.error).toMatch(/status 502/);
  });
});

async function closedPort(): Promise<number> {
  const server = createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = (server.address() as { port: number }).port;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

const FAILED: ProxyCheckResult = {
  reachable: false,
  timezoneMismatch: false,
  dnsThroughProxy: false,
  webrtcExitOnly: true,
  error: "the client hop to the relay failed",
  errorCode: "UND_ERR_SOCKET",
};

describe("proxy check error codes", () => {
  it("sets errorCode from the code of the thrown error", async () => {
    const http = createJsonHttpClient();
    const port = await closedPort();
    const checker = createProxyChecker({
      exitIp: createExitIpReader({ echoUrl: `http://127.0.0.1:${port}/ip`, http }),
      geo: createIpGeoLookup({ baseUrl: `http://127.0.0.1:${port}/geo`, http }),
      dispatcherFor: () => undefined,
    });
    const result = await checker.check(PROXY);
    expect(result.reachable).toBe(false);
    expect(result.errorCode).toBe("ECONNREFUSED");
  });

  it("sets errorCode from the code of the cause, and leaves it out with no code", async () => {
    const withCause = Object.assign(new Error("fetch failed"), { cause: Object.assign(new Error("dns"), { code: "EAI_AGAIN" }) });
    const errors = [withCause, new Error("plain")];
    const checker = createProxyChecker({
      exitIp: {
        read: async () => {
          throw errors.shift();
        },
      },
      geo: { lookup: async () => ({ country: "US", timezone: "UTC" }) },
      dispatcherFor: () => undefined,
    });
    expect(await checker.check(PROXY)).toMatchObject({ reachable: false, error: "fetch failed", errorCode: "EAI_AGAIN" });
    const plain = await checker.check(PROXY);
    expect(plain.error).toBe("plain");
    expect(plain).not.toHaveProperty("errorCode");
  });
});

describe("relayed proxy check", () => {
  const CREDENTIALED: ProxyConfig = { type: "HTTP", host: "proxy.example", port: 8080, username: "u", password: "p" };
  const inner: ProxyChecker = { check: async () => FAILED };

  function fakeRelay(upstreamError: Error) {
    return async (_upstream: unknown, options: ProxyRelayOptions = {}): Promise<ProxyRelay> => {
      options.onUpstreamError?.(upstreamError);
      return {
        endpoint: { host: "127.0.0.1", port: 1 },
        proxy: { type: "HTTP", host: "127.0.0.1", port: 1 },
        close: async () => undefined,
      };
    };
  }

  it("passes the code of the upstream error with its message", async () => {
    const upstream = new UpstreamProxyError("getaddrinfo EAI_AGAIN proxy.example", { code: "EAI_AGAIN" });
    const result = await createRelayedProxyChecker(inner, fakeRelay(upstream)).check(CREDENTIALED);
    expect(result).toMatchObject({ reachable: false, error: "getaddrinfo EAI_AGAIN proxy.example", errorCode: "EAI_AGAIN" });
  });

  it("drops the code of the client hop when the upstream error has none", async () => {
    const result = await createRelayedProxyChecker(inner, fakeRelay(new Error("the relay failed"))).check(CREDENTIALED);
    expect(result.error).toBe("the relay failed");
    expect(result).not.toHaveProperty("errorCode");
  });

  it("reports the socket code that the real relay saw at the upstream", async () => {
    const http = createJsonHttpClient();
    const direct = createProxyChecker({
      exitIp: createExitIpReader({ echoUrl: "http://203.0.113.7/ip", http }),
      geo: createIpGeoLookup({ baseUrl: "http://203.0.113.7/geo", http }),
      dispatcherFor: (proxy) => proxyDispatcher(proxy),
    });
    const upstream: ProxyConfig = { ...CREDENTIALED, host: "127.0.0.1", port: await closedPort() };
    const result = await createRelayedProxyChecker(direct).check(upstream);
    expect(result.reachable).toBe(false);
    expect(result.errorCode).toBe("ECONNREFUSED");
  });
});
