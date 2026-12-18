import { afterEach, describe, expect, it } from "vitest";
import { once } from "node:events";
import { connect, createServer, type AddressInfo, type Socket } from "node:net";
import type { ProxyConfig } from "@antidetect/contracts";
import { createLeaseManager } from "../src/lease/leaseManager.ts";
import { DEFAULT_LEASE_POLICY, type LeaseManager } from "../src/lease/types.ts";
import { startRuleRelay, type RuleRelay, type RuleRelayOptions } from "../src/index.ts";
import type { TunnelTarget } from "../src/upstreamTunnel.ts";
import { ORIGIN_HOST, startFakeHttpProxy, startFakeSocks5 } from "./support/fakeUpstreams.ts";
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
  type RelayTunnel,
  type SourceStep,
} from "./support/leaseFakes.ts";

const USER = "lease-user";
const PASS = "lease-pass";

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()!();
});

function stopLater<T extends { stop(): Promise<void> }>(fake: T): T {
  cleanups.push(() => fake.stop());
  return fake;
}

interface RuleRelayUnderTest {
  relay: RuleRelay;
  errors: string[];
  directCalls: TunnelTarget[];
}

async function ruleRelay(options: RuleRelayOptions = {}): Promise<RuleRelayUnderTest> {
  const errors: string[] = [];
  const directCalls: TunnelTarget[] = [];
  const relay = await startRuleRelay({
    onUpstreamError: (error) => errors.push(error.message),
    directConnect: async (target) => {
      directCalls.push(target);
      throw new Error(`the test forbids a direct connection to ${target.host}`);
    },
    ...options,
  });
  cleanups.push(() => relay.close());
  return { relay, errors, directCalls };
}

async function startedManager(
  steps: SourceStep[],
  extra: Parameters<typeof createFakeSource>[1] = {},
): Promise<LeaseManager> {
  const manager = createLeaseManager({
    source: createFakeSource(steps, extra),
    request: { profileId: "p1", params: {} },
    policy: DEFAULT_LEASE_POLICY,
    clock: createFakeClock(1_000_000),
    sleep: async () => {},
    onEvent: () => {},
  });
  cleanups.push(() => manager.stop());
  await manager.start();
  return manager;
}

async function tunnelTo(relay: RuleRelay, port: number): Promise<RelayTunnel> {
  const tunnel = await openTunnel(relay.port, `${ORIGIN_HOST}:${port}`);
  cleanups.push(() => void tunnel.socket.destroy());
  return tunnel;
}

async function startOrigin(): Promise<number> {
  const origin = stopLater(await startMockHttpServer(() => ({ status: 200, json: { hello: "world" } })));
  return Number(new URL(origin.baseUrl).port);
}

async function listenWith(onConnection: (socket: Socket) => void): Promise<number> {
  const server = createServer(onConnection);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  cleanups.push(() => void server.close());
  return (server.address() as AddressInfo).port;
}

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

describe("the upstreams of a rule relay", () => {
  it.each([
    ["an HTTP proxy with a login", () => startFakeHttpProxy(USER, PASS), { type: "HTTP", username: USER, password: PASS }],
    ["an HTTP proxy with no login", () => startOpenHttpProxy(), { type: "HTTP" }],
    ["a SOCKS5 proxy with a login", () => startFakeSocks5(USER, PASS), { type: "SOCKS5", username: USER, password: PASS }],
  ] as const)("carries a tunnel and a plain request through %s", async (_name, start, proxy) => {
    const echo = stopLater(await startEchoServer());
    const originPort = await startOrigin();
    const fake = stopLater(await start());
    const { relay, directCalls } = await ruleRelay();
    relay.setUpstream({ ...proxy, host: "127.0.0.1", port: fake.port });

    const tunnel = await tunnelTo(relay, echo.port);
    expect(tunnel.status).toBe(200);
    expect(await echoOnce(tunnel.socket, "ping")).toBe("ping");
    const plain = await plainGet(relay.port, `http://${ORIGIN_HOST}:${originPort}/`);
    expect(JSON.parse(plain.body)).toEqual({ hello: "world" });
    expect(fake.events.map((event) => event.authorized)).toEqual([true, true]);
    expect(directCalls).toEqual([]);
  });

  it("carries a tunnel through a SOCKS5 proxy with no login", async () => {
    // The smallest SOCKS5 server: no auth, then one success reply and an echo.
    const greetings: number[][] = [];
    const port = await listenWith((socket) => {
      socket.once("data", (greeting: Buffer) => {
        greetings.push([...greeting]);
        socket.write(Buffer.from([5, 0]));
        socket.once("data", () => {
          socket.write(Buffer.from([5, 0, 0, 1, 127, 0, 0, 1, 0, 0]));
          socket.pipe(socket);
        });
      });
      socket.on("error", () => socket.destroy());
    });
    const { relay } = await ruleRelay();
    relay.setUpstream({ type: "SOCKS5", host: "127.0.0.1", port });

    const tunnel = await tunnelTo(relay, 443);
    expect(tunnel.status).toBe(200);
    expect(await echoOnce(tunnel.socket, "ping")).toBe("ping");
    expect(greetings).toEqual([[5, 1, 0]]);
  });

  it("speaks TLS to an HTTPS proxy", async () => {
    const firstBytes: number[] = [];
    const port = await listenWith((socket) => {
      socket.on("error", () => socket.destroy());
      socket.once("data", (chunk: Buffer) => {
        firstBytes.push(chunk[0]!);
        socket.destroy();
      });
    });
    const { relay, directCalls } = await ruleRelay();
    relay.setUpstream({ type: "HTTPS", host: "127.0.0.1", port });

    expect((await tunnelTo(relay, 443)).status).toBe(502);
    // 22 is the record type of a TLS handshake.
    expect(firstBytes).toEqual([22]);
    expect(directCalls).toEqual([]);
  });

  it("follows a lease manager, which renews after a rejected login", async () => {
    const echo = stopLater(await startEchoServer());
    const fake = stopLater(await startFakeHttpProxy(USER, PASS));
    const { relay } = await ruleRelay();
    relay.setUpstream(await startedManager([fakeLease(fake.port, { password: "stale" }), fakeLease(fake.port)]));

    const tunnel = await tunnelTo(relay, echo.port);
    expect(tunnel.status).toBe(200);
    expect(await echoOnce(tunnel.socket, "ping")).toBe("ping");
    expect(fake.events.map((event) => event.authorized)).toEqual([false, true]);
  });

  it("refuses a type that needs a tunnel and keeps its state", async () => {
    const { relay } = await ruleRelay({ holdMs: 20 });
    const ssh: ProxyConfig = { type: "SSH", host: "proxy.example.com", port: 22, username: USER, password: PASS };
    let message = "";
    try {
      relay.setUpstream(ssh);
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain("not SSH proxy proxy.example.com:22");
    expect(message).not.toContain(USER);
    expect(message).not.toContain(PASS);
    expect((await tunnelTo(relay, 443)).status).toBe(502);
  });
});

describe("the start of a rule relay", () => {
  it("holds a tunnel and a plain request until the upstream comes", async () => {
    const echo = stopLater(await startEchoServer());
    const originPort = await startOrigin();
    const fake = stopLater(await startOpenHttpProxy());
    const { relay } = await ruleRelay();
    let answered = 0;
    const tunnel = tunnelTo(relay, echo.port).finally(() => (answered += 1));
    const plain = plainGet(relay.port, `http://${ORIGIN_HOST}:${originPort}/`).finally(() => (answered += 1));
    await pause(80);
    expect(answered).toBe(0);

    relay.setUpstream({ type: "HTTP", host: "127.0.0.1", port: fake.port });
    expect((await tunnel).status).toBe(200);
    expect((await plain).status).toBe(200);
  });

  it("answers 502 after holdMs and takes a later upstream", async () => {
    const echo = stopLater(await startEchoServer());
    const fake = stopLater(await startOpenHttpProxy());
    const { relay, errors, directCalls } = await ruleRelay({ holdMs: 30 });

    const late = await tunnelTo(relay, echo.port);
    expect(late.status).toBe(502);
    expect((await plainGet(relay.port, `http://${ORIGIN_HOST}/`)).status).toBe(502);
    expect(directCalls).toEqual([]);
    expect(errors).toEqual([]);

    relay.setUpstream({ type: "HTTP", host: "127.0.0.1", port: fake.port });
    expect((await tunnelTo(relay, echo.port)).status).toBe(200);
  });

  it("releases a held request on fail, and answers each later one at once", async () => {
    const echo = stopLater(await startEchoServer());
    const fake = stopLater(await startOpenHttpProxy());
    const { relay, directCalls } = await ruleRelay();
    const held = tunnelTo(relay, echo.port);
    await pause(30);
    relay.fail();

    expect(await held).toMatchObject({ status: 502, body: "" });
    expect(await plainGet(relay.port, `http://${ORIGIN_HOST}/`)).toEqual({ status: 502, body: "" });
    expect(directCalls).toEqual([]);

    relay.setUpstream({ type: "HTTP", host: "127.0.0.1", port: fake.port });
    expect((await tunnelTo(relay, echo.port)).status).toBe(200);
  });
});

describe("a failed upstream of a rule relay", () => {
  it.each(["HTTP", "SOCKS5"] as const)("answers 502 and opens no direct socket with a stopped %s proxy", async (type) => {
    const origin = stopLater(await startMockHttpServer(() => ({ status: 200, json: {} })));
    const originPort = Number(new URL(origin.baseUrl).port);
    const stopped = await startOpenHttpProxy();
    await stopped.stop();
    const { relay, errors, directCalls } = await ruleRelay();
    relay.setUpstream({ type, host: "127.0.0.1", port: stopped.port, username: USER, password: PASS });

    // 127.0.0.1 is a target that a DIRECT route of a lease could reach.
    const tunnel = await openTunnel(relay.port, `127.0.0.1:${originPort}`);
    const plain = await plainGet(relay.port, `http://127.0.0.1:${originPort}/`);
    expect([tunnel.status, plain.status]).toEqual([502, 502]);
    expect(directCalls).toEqual([]);
    expect(origin.requests).toEqual([]);
    expect(errors).toHaveLength(2);
    for (const text of errors) {
      expect(text).toContain(`${type} proxy 127.0.0.1:${stopped.port}`);
      expect(text).not.toContain(USER);
      expect(text).not.toContain(PASS);
    }
  });

  it("names no credential when the proxy rejects the login", async () => {
    const fake = stopLater(await startFakeHttpProxy(USER, PASS));
    const { relay, errors } = await ruleRelay();
    relay.setUpstream({ type: "HTTP", host: "127.0.0.1", port: fake.port, username: "other-user", password: "wrong-pass" });

    const tunnel = await tunnelTo(relay, 443);
    const plain = await plainGet(relay.port, `http://${ORIGIN_HOST}/`);
    expect([tunnel.status, plain.status]).toEqual([502, 502]);
    const texts = errors.join("\n");
    expect(texts).toContain("rejected the credentials");
    expect(texts).not.toMatch(/other-user|wrong-pass/);
  });

  it("answers 502 when a lease cannot renew, with no direct socket", async () => {
    const fake = stopLater(await startFakeHttpProxy(USER, PASS));
    const { relay, errors, directCalls } = await ruleRelay();
    relay.setUpstream(await startedManager([fakeLease(fake.port, { password: "stale" }), null, null, null]));

    const tunnel = await tunnelTo(relay, 443);
    expect(tunnel.status).toBe(502);
    expect(errors.join()).toContain("fails closed");
    expect(errors.join()).not.toContain("stale");
    expect(directCalls).toEqual([]);
  });

  it("refuses a DIRECT script route to a public host", async () => {
    const { relay, directCalls } = await ruleRelay();
    relay.setUpstream(await startedManager([fakeLease(1)], { route: () => "DIRECT" }));
    expect((await openTunnel(relay.port, "203.0.113.9:443")).status).toBe(502);
    expect(directCalls).toEqual([]);
  });
});

describe("the success report of a rule relay", () => {
  it("names each request that the upstream carried, and no failed one", async () => {
    const echo = stopLater(await startEchoServer());
    const originPort = await startOrigin();
    const fake = await startOpenHttpProxy();
    let served = 0;
    const { relay, errors } = await ruleRelay({ onUpstreamOk: () => (served += 1) });
    relay.setUpstream({ type: "HTTP", host: "127.0.0.1", port: fake.port });
    await tunnelTo(relay, echo.port);
    await plainGet(relay.port, `http://${ORIGIN_HOST}:${originPort}/`);
    expect([served, errors.length]).toEqual([2, 0]);
    await fake.stop();
    await tunnelTo(relay, echo.port);
    await plainGet(relay.port, `http://${ORIGIN_HOST}:${originPort}/`);
    expect([served, errors.length]).toEqual([2, 2]);
  });
});

describe("the end of the connections of a rule relay", () => {
  it("ends the open tunnels of the old upstream when another one comes", async () => {
    const echo = stopLater(await startEchoServer());
    const first = stopLater(await startOpenHttpProxy());
    const second = stopLater(await startOpenHttpProxy());
    const { relay, errors } = await ruleRelay();
    const upstream: ProxyConfig = { type: "HTTP", host: "127.0.0.1", port: first.port };
    relay.setUpstream(upstream);
    const old = await tunnelTo(relay, echo.port);
    relay.setUpstream(upstream);
    expect(await echoOnce(old.socket, "kept")).toBe("kept");

    const ended = once(old.socket, "close");
    relay.setUpstream({ type: "HTTP", host: "127.0.0.1", port: second.port });
    await ended;
    const fresh = await tunnelTo(relay, echo.port);
    expect(await echoOnce(fresh.socket, "new")).toBe("new");
    expect(first.events).toHaveLength(1);
    expect(second.events).toHaveLength(1);
    expect(errors).toEqual([]);
  });

  it("ends open tunnels and held requests on close, and then refuses connections", async () => {
    const echo = stopLater(await startEchoServer());
    const fake = stopLater(await startOpenHttpProxy());
    const open = await ruleRelay();
    open.relay.setUpstream({ type: "HTTP", host: "127.0.0.1", port: fake.port });
    const tunnel = await tunnelTo(open.relay, echo.port);
    const tunnelEnd = once(tunnel.socket, "close");
    await open.relay.close();
    await tunnelEnd;
    await expect(openTunnel(open.relay.port, "example.com:443")).rejects.toThrow(/ECONNREFUSED/);
    expect(() => open.relay.setUpstream({ type: "HTTP", host: "127.0.0.1", port: fake.port })).toThrow("the rule relay is closed");

    const starting = await ruleRelay();
    const held = connect(starting.relay.port, "127.0.0.1");
    held.on("error", () => held.destroy());
    const heldEnd = once(held, "close");
    held.write("CONNECT example.com:443 HTTP/1.1\r\nHost: example.com:443\r\n\r\n");
    await pause(30);
    await starting.relay.close();
    await heldEnd;
    expect(starting.directCalls).toEqual([]);
  });
});
