// What a page can read of a failed proxy: a 502 with no body, for the profile relay and the rule
// relay. The reason goes to the owner of the relay only.

import { afterEach, describe, expect, it } from "vitest";
import { once } from "node:events";
import { connect } from "node:net";
import type { ProxyConfig } from "@antidetect/contracts";
import { createLeaseManager } from "../src/lease/leaseManager.ts";
import { DEFAULT_LEASE_POLICY, type LeaseManager } from "../src/lease/types.ts";
import { startProxyRelay, startRuleRelay } from "../src/index.ts";
import { startFakeHttpProxy } from "./support/fakeUpstreams.ts";
import { createFakeClock, createFakeSource, fakeLease, startOpenHttpProxy } from "./support/leaseFakes.ts";

const PROXY_HOST = "127.0.0.1";
const SITE = "site.example.com";

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()!();
});

// The whole reply, from the status line to the end of the connection.
async function rawReply(port: number, requestLine: string): Promise<string> {
  const socket = connect(port, PROXY_HOST);
  socket.write(`${requestLine} HTTP/1.1\r\nHost: ${SITE}\r\nConnection: close\r\n\r\n`);
  let text = "";
  socket.on("data", (chunk: Buffer) => (text += chunk.toString("latin1")));
  await once(socket, "close");
  return text;
}

async function expectSilent502(relayPort: number, proxyPort: number): Promise<void> {
  for (const line of [`CONNECT ${SITE}:443`, `GET http://${SITE}/`]) {
    const reply = await rawReply(relayPort, line);
    const [head = "", body] = reply.split("\r\n\r\n");
    expect(head.split("\r\n")[0], line).toBe("HTTP/1.1 502 Bad Gateway");
    expect(body, line).toBe("");
    expect(head, line).not.toMatch(/proxy|relay|lease/i);
    for (const value of [PROXY_HOST, SITE, String(proxyPort)]) expect(head, line).not.toContain(value);
  }
}

async function stoppedPort(): Promise<number> {
  const stopped = await startOpenHttpProxy();
  await stopped.stop();
  return stopped.port;
}

async function managerOn(port: number): Promise<LeaseManager> {
  const manager = createLeaseManager({
    source: createFakeSource([fakeLease(port), null, null, null]),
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

async function ruleRelayOn(upstream: ProxyConfig | LeaseManager | null, holdMs?: number) {
  const errors: string[] = [];
  const relay = await startRuleRelay({ onUpstreamError: (error) => errors.push(error.message), ...(holdMs === undefined ? {} : { holdMs }) });
  cleanups.push(() => relay.close());
  if (upstream) relay.setUpstream(upstream);
  return { relay, errors };
}

describe("the 502 of a relay", () => {
  it.each(["HTTP", "HTTPS", "SOCKS5"] as const)("names nothing of a dead %s proxy, and reports the full reason", async (type) => {
    const port = await stoppedPort();
    const upstream: ProxyConfig = { type, host: PROXY_HOST, port, username: "user", password: "pass" };
    const reason = new RegExp(`${type} proxy ${PROXY_HOST}:${port}.*ECONNREFUSED`);
    const errors: string[] = [];
    const profile = await startProxyRelay(upstream, { onUpstreamError: (error) => errors.push(error.message) });
    cleanups.push(() => profile.close());
    await expectSilent502(profile.endpoint.port, port);
    expect(errors).toEqual([expect.stringMatching(reason), expect.stringMatching(reason)]);

    const rule = await ruleRelayOn(upstream);
    await expectSilent502(rule.relay.port, port);
    expect(rule.errors).toEqual([expect.stringMatching(reason), expect.stringMatching(reason)]);
  });

  it("names nothing of a proxy that rejects the login", async () => {
    const fake = await startFakeHttpProxy("user", "pass");
    cleanups.push(() => fake.stop());
    const { relay, errors } = await ruleRelayOn({ type: "HTTP", host: PROXY_HOST, port: fake.port, username: "user", password: "wrong" });
    await expectSilent502(relay.port, fake.port);
    expect(errors).toHaveLength(2);
  });

  it("names nothing of a lease that cannot renew", async () => {
    const port = await stoppedPort();
    const profile = await startProxyRelay(await managerOn(port));
    cleanups.push(() => profile.close());
    await expectSilent502(profile.endpoint.port, port);
    const rule = await ruleRelayOn(await managerOn(port));
    await expectSilent502(rule.relay.port, port);
    expect(rule.errors.join()).toContain("fails closed");
  });

  it("names nothing of a rule that failed or did not start in time", async () => {
    const late = await ruleRelayOn(null, 10);
    await expectSilent502(late.relay.port, late.relay.port);
    const failed = await ruleRelayOn(null);
    failed.relay.fail();
    await expectSilent502(failed.relay.port, failed.relay.port);
  });
});
