import { afterEach, describe, expect, it } from "vitest";
import { createServer } from "node:net";
import { once } from "node:events";
import { createLeaseManager } from "../src/lease/leaseManager.ts";
import { DEFAULT_LEASE_POLICY, type LeaseEvent, type LeaseManager, type ProxySource } from "../src/lease/types.ts";
import { directAllowed, leaseFaultOf, startProxyRelay, type ProxyRelay } from "../src/relay.ts";
import { UpstreamProxyError, type TunnelTarget } from "../src/upstreamTunnel.ts";
import { ORIGIN_HOST, startFakeHttpProxy, type FakeUpstream } from "./support/fakeUpstreams.ts";
import { startMockHttpServer } from "./support/mockHttpServer.ts";
import {
  createFakeClock,
  createFakeSource,
  echoOnce,
  fakeLease,
  openTunnel,
  plainGet,
  startEchoServer,
  startOpenHttpProxy,
  type FakeClock,
  type FakeSource,
  type SourceStep,
} from "./support/leaseFakes.ts";

const USER = "lease-user";
const PASS = "lease-pass";
const MINUTE = 60_000;

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()!();
});

async function fakeProxy(): Promise<FakeUpstream> {
  const fake = await startFakeHttpProxy(USER, PASS);
  cleanups.push(() => fake.stop());
  return fake;
}

async function echoPort(): Promise<number> {
  const echo = await startEchoServer();
  cleanups.push(() => echo.stop());
  return echo.port;
}

async function originPort(): Promise<number> {
  const origin = await startMockHttpServer((request) =>
    request.path === "/hello" ? { status: 200, json: { hello: "world" } } : undefined,
  );
  cleanups.push(() => origin.stop());
  return Number(new URL(origin.baseUrl).port);
}

async function closedPort(): Promise<number> {
  const server = createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = (server.address() as { port: number }).port;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

interface LeaseRelay {
  relay: ProxyRelay;
  manager: LeaseManager;
  source: FakeSource;
  clock: FakeClock;
  events: LeaseEvent[];
  sleeps: number[];
  directCalls: TunnelTarget[];
  errors: string[];
}

async function leaseRelay(
  steps: SourceStep[],
  extra: Parameters<typeof createFakeSource>[1] = {},
  realDirect = false,
): Promise<LeaseRelay> {
  const source = createFakeSource(steps, extra);
  const clock = createFakeClock(1_000_000);
  const events: LeaseEvent[] = [];
  const sleeps: number[] = [];
  const manager = createLeaseManager({
    source,
    request: { profileId: "p1", params: {} },
    policy: DEFAULT_LEASE_POLICY,
    clock,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    onEvent: (event) => {
      events.push(event);
    },
  });
  cleanups.push(() => manager.stop());
  await manager.start();
  const directCalls: TunnelTarget[] = [];
  const errors: string[] = [];
  const relay = await startProxyRelay(manager, {
    onUpstreamError: (error) => errors.push(error.message),
    directConnect: realDirect
      ? undefined
      : async (target) => {
          directCalls.push(target);
          throw new Error(`the test forbids a direct connection to ${target.host}`);
        },
  });
  cleanups.push(() => relay.close());
  return { relay, manager, source, clock, events, sleeps, directCalls, errors };
}

async function waitFor(condition: () => boolean): Promise<void> {
  for (let tick = 0; tick < 200; tick += 1) {
    if (condition()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error("the condition did not hold within 1 s");
}

describe("relay with a lease manager: renewal", () => {
  it("moves new tunnels to the new lease 60 s before expiry while an open tunnel keeps flowing", async () => {
    const port = await echoPort();
    const first = await fakeProxy();
    const second = await fakeProxy();
    const t = await leaseRelay([
      fakeLease(first.port, { expiresAt: 1_000_000 + 10 * MINUTE }),
      fakeLease(second.port, { expiresAt: 1_000_000 + 30 * MINUTE }),
    ]);

    const open = await openTunnel(t.relay.endpoint.port, `${ORIGIN_HOST}:${port}`);
    cleanups.push(() => void open.socket.destroy());
    expect(open.status).toBe(200);
    expect(await echoOnce(open.socket, "before")).toBe("before");

    t.clock.advance(9 * MINUTE);
    await waitFor(() => t.manager.current()?.port === second.port);
    expect(t.source.renewals.map((renewal) => renewal.fault)).toEqual(["expired"]);

    expect(await echoOnce(open.socket, "after")).toBe("after");
    const fresh = await openTunnel(t.relay.endpoint.port, `${ORIGIN_HOST}:${port}`);
    cleanups.push(() => void fresh.socket.destroy());
    expect(fresh.status).toBe(200);
    expect(await echoOnce(fresh.socket, "new")).toBe("new");
    expect(first.events.filter((event) => event.kind === "CONNECT")).toHaveLength(1);
    expect(second.events).toEqual([{ kind: "CONNECT", target: `${ORIGIN_HOST}:${port}`, authorized: true }]);
  });

  it("renews on a 407 and carries the CONNECT on the next lease", async () => {
    const port = await echoPort();
    const rejecting = await fakeProxy();
    const good = await fakeProxy();
    const t = await leaseRelay([fakeLease(rejecting.port, { password: "stale" }), fakeLease(good.port)]);

    const tunnel = await openTunnel(t.relay.endpoint.port, `${ORIGIN_HOST}:${port}`);
    cleanups.push(() => void tunnel.socket.destroy());
    expect(tunnel.status).toBe(200);
    expect(await echoOnce(tunnel.socket, "ok")).toBe("ok");
    expect(t.source.renewals.map((renewal) => renewal.fault)).toEqual(["auth_rejected"]);
    expect(rejecting.events.at(-1)!.authorized).toBe(false);
    expect(t.events.at(-1)).toMatchObject({ fault: "auth_rejected" });
  });

  it("renews on a 407 and carries a plain request on the next lease", async () => {
    const port = await originPort();
    const rejecting = await fakeProxy();
    const good = await fakeProxy();
    const t = await leaseRelay([fakeLease(rejecting.port, { password: "stale" }), fakeLease(good.port)]);

    const reply = await plainGet(t.relay.endpoint.port, `http://${ORIGIN_HOST}:${port}/hello`);
    expect(reply.status).toBe(200);
    expect(JSON.parse(reply.body)).toEqual({ hello: "world" });
    expect(t.source.renewals.map((renewal) => renewal.fault)).toEqual(["auth_rejected"]);
    expect(good.events.at(-1)).toMatchObject({ kind: "PLAIN", authorized: true });
  });

  it("maps a 503 to unavailable and a refused socket to connect_failed", async () => {
    const port = await echoPort();
    const busy = await startOpenHttpProxy(503);
    cleanups.push(() => busy.stop());
    const good = await fakeProxy();
    const unavailable = await leaseRelay([fakeLease(busy.port), fakeLease(good.port)]);
    expect((await openTunnel(unavailable.relay.endpoint.port, `${ORIGIN_HOST}:${port}`)).status).toBe(200);
    expect(unavailable.source.renewals.map((renewal) => renewal.fault)).toEqual(["unavailable"]);

    const refused = await leaseRelay([fakeLease(await closedPort()), fakeLease(good.port)]);
    expect((await openTunnel(refused.relay.endpoint.port, `${ORIGIN_HOST}:${port}`)).status).toBe(200);
    expect(refused.source.renewals.map((renewal) => renewal.fault)).toEqual(["connect_failed"]);
  });

  it("answers 502 and fails closed after three failed renewals", async () => {
    const port = await echoPort();
    const rejecting = await fakeProxy();
    const t = await leaseRelay([fakeLease(rejecting.port, { password: "stale" }), null, new Error("gateway down"), null]);

    const tunnel = await openTunnel(t.relay.endpoint.port, `${ORIGIN_HOST}:${port}`);
    expect(tunnel.status).toBe(502);
    expect(t.errors.at(-1)).toContain("the lease renewal failed, so the relay fails closed");
    expect(t.errors.at(-1)).not.toContain("stale");
    expect(t.manager.state()).toBe("fail");
    expect(t.sleeps).toEqual([1000, 2000]);

    const later = await plainGet(t.relay.endpoint.port, `http://${ORIGIN_HOST}:${port}/`);
    expect(later.status).toBe(502);
    expect(t.errors.at(-1)).toContain("fake has no working lease, so the relay fails closed");
    expect(t.directCalls).toEqual([]);
  });

  it("sends concurrent failures into one renewal", async () => {
    const port = await echoPort();
    const rejecting = await fakeProxy();
    const good = await fakeProxy();
    const t = await leaseRelay([fakeLease(rejecting.port, { password: "stale" }), fakeLease(good.port)]);

    const tunnels = await Promise.all(
      [1, 2, 3].map(() => openTunnel(t.relay.endpoint.port, `${ORIGIN_HOST}:${port}`)),
    );
    for (const tunnel of tunnels) cleanups.push(() => void tunnel.socket.destroy());
    expect(tunnels.map((tunnel) => tunnel.status)).toEqual([200, 200, 200]);
    expect(t.source.renewals).toHaveLength(1);
  });
});

describe("relay with a lease manager: recovery", () => {
  // A manager in recovery: no current lease, and wake counts the early rounds asked for.
  function recoveringManager(source: ProxySource): LeaseManager & { wakes: number } {
    const manager = {
      source,
      wakes: 0,
      start: async () => null,
      current: () => null,
      fault: async () => null,
      renewNow: async () => null,
      route: async () => "PROXY UPSTREAM",
      state: () => "recovering" as const,
      recovery: () => null,
      wake: () => {
        manager.wakes += 1;
      },
      stop: () => undefined,
    };
    return manager;
  }

  it("fails a request closed, asks for one early round and opens no socket", async () => {
    const port = await echoPort();
    const proxy = await fakeProxy();
    const manager = recoveringManager(createFakeSource([fakeLease(proxy.port)]));
    const errors: string[] = [];
    const directCalls: TunnelTarget[] = [];
    const relay = await startProxyRelay(manager, {
      onUpstreamError: (error) => errors.push(error.message),
      directConnect: async (target) => {
        directCalls.push(target);
        throw new Error(`the test forbids a direct connection to ${target.host}`);
      },
    });
    cleanups.push(() => relay.close());

    const tunnel = await openTunnel(relay.endpoint.port, `${ORIGIN_HOST}:${port}`);
    expect(tunnel.status).toBe(502);
    expect(manager.wakes).toBe(1);
    expect(errors.at(-1)).toContain("the fake lease is recovering, so the relay fails closed until it recovers");
    const plain = await plainGet(relay.endpoint.port, `http://${ORIGIN_HOST}:${port}/`);
    expect(plain.status).toBe(502);
    expect(manager.wakes).toBe(2);
    expect(proxy.events).toEqual([]);
    expect(directCalls).toEqual([]);
  });
});

describe("relay with a lease manager: routes", () => {
  it("refuses DIRECT to a public host with no direct connection attempt", async () => {
    const t = await leaseRelay([fakeLease(1)], { route: () => "DIRECT" });

    const tunnel = await openTunnel(t.relay.endpoint.port, "203.0.113.9:443");
    expect(tunnel.status).toBe(502);
    expect(t.errors.at(-1)).toContain("DIRECT to 203.0.113.9 is refused");
    const named = await openTunnel(t.relay.endpoint.port, "example.com:443");
    expect(named.status).toBe(502);
    const plain = await plainGet(t.relay.endpoint.port, "http://203.0.113.9/");
    expect(plain.status).toBe(502);
    expect(t.directCalls).toEqual([]);
  });

  it("carries DIRECT to 127.0.0.1 for a tunnel and a plain request", async () => {
    const echo = await echoPort();
    const origin = await originPort();
    const t = await leaseRelay([fakeLease(1)], { route: () => "DIRECT" }, true);

    const tunnel = await openTunnel(t.relay.endpoint.port, `127.0.0.1:${echo}`);
    cleanups.push(() => void tunnel.socket.destroy());
    expect(tunnel.status).toBe(200);
    expect(await echoOnce(tunnel.socket, "local")).toBe("local");
    const plain = await plainGet(t.relay.endpoint.port, `http://127.0.0.1:${origin}/hello`);
    expect(plain.status).toBe(200);
  });

  it("refuses a PAC proxy outside upstreamHosts without opening a socket to it", async () => {
    const port = await echoPort();
    const open = await startOpenHttpProxy();
    cleanups.push(() => open.stop());
    const route = (): string => `PROXY 127.0.0.1:${open.port}`;

    const listed = await leaseRelay([fakeLease(1)], { route, upstreamHosts: ["proxy.allowed.test"] });
    const refused = await openTunnel(listed.relay.endpoint.port, `${ORIGIN_HOST}:${port}`);
    expect(refused.status).toBe(502);
    expect(listed.errors.at(-1)).toContain("not in the upstreamHosts");
    const unlisted = await leaseRelay([fakeLease(1)], { route });
    expect((await openTunnel(unlisted.relay.endpoint.port, `${ORIGIN_HOST}:${port}`)).status).toBe(502);
    expect(open.events).toEqual([]);
  });

  it("carries a PAC proxy inside upstreamHosts with no credentials", async () => {
    const port = await echoPort();
    const open = await startOpenHttpProxy();
    cleanups.push(() => open.stop());
    const t = await leaseRelay([fakeLease(1)], {
      route: () => `PROXY 127.0.0.1:${open.port}`,
      upstreamHosts: ["127.0.0.1"],
    });

    const tunnel = await openTunnel(t.relay.endpoint.port, `${ORIGIN_HOST}:${port}`);
    cleanups.push(() => void tunnel.socket.destroy());
    expect(tunnel.status).toBe(200);
    expect(open.events).toEqual([{ kind: "CONNECT", target: `${ORIGIN_HOST}:${port}`, authorized: true }]);
  });

  it("falls through a list to the next target", async () => {
    const port = await echoPort();
    const good = await fakeProxy();
    const t = await leaseRelay([fakeLease(good.port)], { route: () => "DIRECT; PROXY UPSTREAM" });

    const tunnel = await openTunnel(t.relay.endpoint.port, `${ORIGIN_HOST}:${port}`);
    cleanups.push(() => void tunnel.socket.destroy());
    expect(tunnel.status).toBe(200);
    expect(good.events).toHaveLength(1);
    expect(t.directCalls).toEqual([]);
  });
});

describe("leaseFaultOf", () => {
  it("maps upstream errors to the faults of spec 2.2", () => {
    const fault = (status?: number, code?: string) => leaseFaultOf(new UpstreamProxyError("x", { status, code }));
    expect(fault(407)).toBe("auth_rejected");
    expect(fault(undefined, "SOCKS_AUTH_REJECTED")).toBe("auth_rejected");
    expect(fault(503)).toBe("unavailable");
    expect(fault(502)).toBeNull();
    expect(fault(404)).toBeNull();
    expect(fault(undefined, "SOCKS_REPLY_1")).toBe("unavailable");
    expect(fault(undefined, "SOCKS_REPLY_4")).toBeNull();
    expect(fault(undefined, "ETIMEDOUT")).toBe("timeout");
    expect(fault(undefined, "ECONNREFUSED")).toBe("connect_failed");
    expect(fault()).toBe("connect_failed");
    for (const code of ["EAI_AGAIN", "ENETUNREACH", "ENETDOWN", "EHOSTUNREACH"]) expect(fault(undefined, code), code).toBe("network");
    expect(fault(undefined, "ENOTFOUND")).toBe("connect_failed");
    expect(leaseFaultOf(new Error("not upstream"))).toBeNull();
  });
});

describe("directAllowed", () => {
  it("allows localhost and loopback or private literals only", () => {
    for (const host of ["localhost", "127.0.0.1", "127.9.9.9", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "::1", "fd00::1", "fe80::1"]) { // publish-audit: allow private range classifier
      expect(directAllowed(host), host).toBe(true);
    }
    for (const host of ["203.0.113.9", "8.8.8.8", "172.32.0.1", "example.com", "localhost.example.com", "2001:db8::1", "::ffff:8.8.8.8"]) { // publish-audit: allow private range classifier
      expect(directAllowed(host), host).toBe(false);
    }
  });
});
