import { afterEach, describe, expect, it } from "vitest";
import { createLeaseManager } from "../src/lease/leaseManager.ts";
import { DEFAULT_LEASE_POLICY, type LeaseEvent, type LeaseManager } from "../src/lease/types.ts";
import { startProxyRelay, type ProxyRelay } from "../src/relay.ts";
import { createScriptSource, type ScriptSource } from "../src/script/index.ts";
import type { TunnelTarget } from "../src/upstreamTunnel.ts";
import { ORIGIN_HOST, startFakeHttpProxy } from "./support/fakeUpstreams.ts";
import { startMockHttpServer } from "./support/mockHttpServer.ts";
import { createFakeClock, echoOnce, openTunnel, plainGet, startEchoServer, startOpenHttpProxy } from "./support/leaseFakes.ts";

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()!();
});

async function stopLater<T extends { stop(): Promise<void> }>(started: Promise<T>): Promise<T> {
  const server = await started;
  cleanups.push(() => server.stop());
  return server;
}

interface ScriptRelay {
  source: ScriptSource;
  manager: LeaseManager;
  relay: ProxyRelay;
  events: LeaseEvent[];
  directCalls: TunnelTarget[];
  errors: string[];
  started: Awaited<ReturnType<LeaseManager["start"]>>;
}

// A real script source under a real lease manager and relay. A direct
// connection fails the test.
async function scriptRelay(script: string, secrets: Record<string, string> = {}, params: Record<string, unknown> = {}): Promise<ScriptRelay> {
  const source = await createScriptSource({ id: "s1", source: script, secrets: { get: async (name) => secrets[name] ?? null }, params });
  cleanups.push(() => source.dispose());
  const events: LeaseEvent[] = [];
  const manager = createLeaseManager({
    source,
    request: { profileId: "p1", params: {} },
    policy: DEFAULT_LEASE_POLICY,
    clock: createFakeClock(1_000_000),
    sleep: async () => {},
    onEvent: (event) => {
      events.push(event);
    },
  });
  cleanups.push(() => manager.stop());
  const started = await manager.start();
  const directCalls: TunnelTarget[] = [];
  const errors: string[] = [];
  const relay = await startProxyRelay(manager, {
    onUpstreamError: (error) => errors.push(error.message),
    directConnect: async (target) => {
      directCalls.push(target);
      throw new Error(`the test forbids a direct connection to ${target.host}`);
    },
  });
  cleanups.push(() => relay.close());
  return { source, manager, relay, events, directCalls, errors, started };
}

describe("relay with a plain PAC script (spec 3.3, Plain PAC)", () => {
  it("routes an unchanged PAC file by host to unauthenticated proxies", async () => {
    const echo = await stopLater(startEchoServer());
    const origin = await stopLater(
      startMockHttpServer((request) => (request.path === "/hello" ? { status: 200, json: { hello: "world" } } : undefined)),
    );
    const originPort = new URL(origin.baseUrl).port;
    const first = await stopLater(startOpenHttpProxy());
    const second = await stopLater(startOpenHttpProxy());
    const pac = `
function FindProxyForURL(url, host) {
  if (isPlainHostName(host)) return "DIRECT";
  if (dnsDomainIs(host, "${ORIGIN_HOST}")) return "PROXY 127.0.0.1:${first.port}";
  return "PROXY 127.0.0.1:${second.port}";
}
`;
    const t = await scriptRelay(pac);
    expect(t.source.plainPac).toBe(true);
    expect(t.started).toBeNull();
    expect(t.manager.current()).toBeNull();
    expect(t.manager.state()).toBe("ok");

    const byDomain = await openTunnel(t.relay.endpoint.port, `${ORIGIN_HOST}:${echo.port}`);
    cleanups.push(() => void byDomain.socket.destroy());
    expect(byDomain.status).toBe(200);
    expect(await echoOnce(byDomain.socket, "first")).toBe("first");
    const byFallback = await openTunnel(t.relay.endpoint.port, `127.0.0.1:${echo.port}`);
    cleanups.push(() => void byFallback.socket.destroy());
    expect(byFallback.status).toBe(200);
    expect(await echoOnce(byFallback.socket, "second")).toBe("second");
    const plain = await plainGet(t.relay.endpoint.port, `http://${ORIGIN_HOST}:${originPort}/hello`);
    expect(plain.status).toBe(200);
    expect(JSON.parse(plain.body)).toEqual({ hello: "world" });

    expect(first.events).toEqual([
      { kind: "CONNECT", target: `${ORIGIN_HOST}:${echo.port}`, authorized: true },
      { kind: "PLAIN", target: `http://${ORIGIN_HOST}:${originPort}/hello`, authorized: true },
    ]);
    expect(second.events).toEqual([{ kind: "CONNECT", target: `127.0.0.1:${echo.port}`, authorized: true }]);
    expect(t.events).toEqual([]);
  });

  it("keeps the DIRECT rule and fails closed on UPSTREAM, with no direct socket", async () => {
    const t = await scriptRelay(`
function FindProxyForURL(url, host) {
  if (isPlainHostName(host)) return "DIRECT";
  return "PROXY UPSTREAM";
}
`);

    const direct = await openTunnel(t.relay.endpoint.port, "intranet:443");
    expect(direct.status).toBe(502);
    expect(t.errors.at(-1)).toContain("DIRECT to intranet is refused");
    const upstream = await openTunnel(t.relay.endpoint.port, "lease.test:443");
    expect(upstream.status).toBe(502);
    expect(t.errors.at(-1)).toContain("s1 has no working lease, so the relay fails closed");
    expect(t.directCalls).toEqual([]);
    await expect(t.manager.renewNow()).rejects.toThrow(/plain PAC and holds no lease to renew/);
  });

  it("keeps a plain PAC script with meta.upstreamHosts to those hosts", async () => {
    const open = await stopLater(startOpenHttpProxy());
    const t = await scriptRelay(`
var meta = { name: "Listed", upstreamHosts: ["proxy.allowed.test"], secrets: [], params: {} };
function FindProxyForURL(url, host) { return "PROXY 127.0.0.1:${open.port}"; }
`);

    const refused = await openTunnel(t.relay.endpoint.port, `${ORIGIN_HOST}:443`);
    expect(refused.status).toBe(502);
    expect(t.errors.at(-1)).toContain("not in the upstreamHosts");
    expect(open.events).toEqual([]);
  });
});

const RENEWING_SCRIPT = `
var meta = {
  name: "Renewing",
  upstreamHosts: ["127.0.0.1"],
  secrets: ["fake.password"],
  params: {}
};

function acquire(ctx, request) {
  return { type: "HTTP", host: "127.0.0.1", port: ctx.params.first, username: "lease-user", password: "stale" };
}

function renew(ctx, lease, fault) {
  ctx.log("renew " + fault + " from " + lease.port + " password " + typeof lease.password);
  return { type: "HTTP", host: "127.0.0.1", port: ctx.params.second, username: "lease-user", password: ctx.secret("fake.password") };
}
`;

describe("relay with a lifecycle script", () => {
  it("runs the script's renew hook on a 407 and carries the CONNECT on the renewed lease", async () => {
    const echo = await stopLater(startEchoServer());
    const rejecting = await stopLater(startFakeHttpProxy("lease-user", "lease-pass"));
    const good = await stopLater(startFakeHttpProxy("lease-user", "lease-pass"));
    const t = await scriptRelay(RENEWING_SCRIPT, { "fake.password": "lease-pass" }, { first: rejecting.port, second: good.port });
    expect(t.started?.port).toBe(rejecting.port);

    const tunnel = await openTunnel(t.relay.endpoint.port, `${ORIGIN_HOST}:${echo.port}`);
    cleanups.push(() => void tunnel.socket.destroy());
    expect(tunnel.status).toBe(200);
    expect(await echoOnce(tunnel.socket, "renewed")).toBe("renewed");

    expect(t.source.logs()).toEqual([`renew auth_rejected from ${rejecting.port} password undefined`]);
    expect(t.manager.current()?.port).toBe(good.port);
    expect(rejecting.events.at(-1)).toMatchObject({ kind: "CONNECT", authorized: false });
    expect(good.events).toEqual([{ kind: "CONNECT", target: `${ORIGIN_HOST}:${echo.port}`, authorized: true }]);
    expect(t.events.map((event) => event.fault)).toEqual(["acquired", "auth_rejected"]);
    expect(t.directCalls).toEqual([]);
  });
});
