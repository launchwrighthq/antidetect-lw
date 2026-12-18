import { afterEach, describe, expect, it } from "vitest";
import type { ProxyConfig } from "@antidetect/contracts";
import {
  createDnsProbe,
  createExitIpReader,
  createIpGeoLookup,
  createJsonHttpClient,
  createProxyChecker,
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
