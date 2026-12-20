import { describe, expect, it } from "vitest";
import { createLeaseManager } from "../src/lease/leaseManager.ts";
import { failureFaultOf } from "../src/lease/networkFault.ts";
import { UpstreamProxyError } from "../src/upstreamTunnel.ts";
import {
  DEFAULT_LEASE_POLICY,
  type Lease,
  type LeaseEvent,
  type LeaseManager,
  type LeasePolicy,
  type LeaseRecoveryState,
} from "../src/lease/types.ts";
import { createFakeClock, createFakeSource, fakeLease, type FakeClock, type FakeSource, type SourceStep } from "./support/leaseFakes.ts";

const SECOND = 1000;
const START = 1_000_000;
const AT_LAUNCH = { enabled: true, firstSeconds: 30, maxSeconds: 300, atLaunch: true };
const PINNED: Partial<LeasePolicy> = { onFault: "same", recovery: AT_LAUNCH };

const timeoutError = (): Error => new UpstreamProxyError("the upstream proxy 127.0.0.1:1 timed out", { code: "ETIMEDOUT" });
const dnsError = (): Error => Object.assign(new Error("getaddrinfo EAI_AGAIN proxy.webshare.io"), { code: "EAI_AGAIN" });
const authError = (): Error => new UpstreamProxyError("the upstream proxy rejected the credentials (HTTP 407)", { status: 407 });

interface Launch {
  source: FakeSource;
  clock: FakeClock;
  events: LeaseEvent[];
  recoveries: Array<LeaseRecoveryState | null>;
  manager: LeaseManager;
  // Ends the outage: every later check passes.
  restore(): void;
}

interface LaunchOptions {
  policy?: Partial<LeasePolicy>;
  stored?: Lease | null;
  // The answer of stillValid. Absent: the source has no stillValid.
  listed?: boolean;
  // What a check throws while the outage lasts. A function of the lease, or one error for all.
  checkError?: Error | ((lease: Lease) => Error | null);
}

function launch(steps: SourceStep[], options: LaunchOptions): Launch {
  const clock = createFakeClock(START);
  const events: LeaseEvent[] = [];
  const recoveries: Array<LeaseRecoveryState | null> = [];
  const source = createFakeSource(steps);
  if (options.listed !== undefined) {
    const listed = options.listed;
    source.stillValid = async () => listed;
  }
  let down = true;
  const failure = (lease: Lease): Error | null => {
    if (!down) return null;
    const error = options.checkError ?? timeoutError();
    return typeof error === "function" ? error(lease) : error;
  };
  const manager = createLeaseManager({
    source,
    request: { profileId: "p1", params: {} },
    policy: { ...DEFAULT_LEASE_POLICY, ...(options.policy ?? PINNED) },
    storedLease: options.stored === undefined ? fakeLease(1) : options.stored,
    storedExitIp: "exit-1",
    clock,
    sleep: async () => undefined,
    check: async (lease) => {
      const error = failure(lease);
      if (error) throw error;
      return { exitIp: `exit-${lease.port}`, country: null };
    },
    onEvent: (event) => {
      events.push(event);
    },
    onRecovery: (state) => {
      recoveries.push(state);
    },
  });
  return {
    source,
    clock,
    events,
    recoveries,
    manager,
    restore: () => {
      down = false;
    },
  };
}

const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

describe("recovery at launch", () => {
  it("opens on a stored pinned lease whose every try times out, and returns to the same address", async () => {
    const l = launch([], { listed: true });
    await expect(l.manager.start()).resolves.toBeNull();
    expect(l.manager.state()).toBe("recovering");
    expect(l.manager.current()).toBeNull();
    expect(l.manager.recovery()).toMatchObject({ base: fakeLease(1), fault: "timeout", nextAttemptAt: START + 30 * SECOND });
    expect(l.events).toHaveLength(1);
    expect(l.events[0]).toMatchObject({ fault: "timeout", fromExit: "exit-1", toExit: null, recovering: true });
    expect(l.recoveries.at(-1)).toMatchObject({ base: fakeLease(1) });

    l.restore();
    l.clock.advance(30 * SECOND);
    await settle();
    expect(l.manager.state()).toBe("ok");
    expect(l.manager.current()).toEqual(fakeLease(1));
    expect(l.events.at(-1)).toMatchObject({ fault: "recovered", fromExit: "exit-1", toExit: "exit-1" });
    expect(l.recoveries.at(-1)).toBeNull();
    expect([l.source.acquires, l.source.renewals]).toEqual([[], []]);
  });

  it("opens on a network fault with onFault next, and keeps the address", async () => {
    const l = launch([], { policy: { recovery: AT_LAUNCH }, checkError: dnsError() });
    await expect(l.manager.start()).resolves.toBeNull();
    expect(l.manager.recovery()).toMatchObject({ base: fakeLease(1), fault: "network" });
    l.restore();
    l.clock.advance(30 * SECOND);
    await settle();
    expect(l.manager.current()).toEqual(fakeLease(1));
    expect([l.source.acquires, l.source.renewals]).toEqual([[], []]);
  });

  it("acquires as before on a timeout with onFault next, and fails when every candidate times out", async () => {
    const l = launch([fakeLease(2), fakeLease(3), fakeLease(4)], { policy: { recovery: AT_LAUNCH } });
    await expect(l.manager.start()).rejects.toThrow(/no working lease after 3 attempts/);
    expect(l.source.acquires).toHaveLength(3);
    expect(l.recoveries).toEqual([]);
  });

  it("opens on a pinned lease whose proxy refuses the connect or answers 503", async () => {
    const refused = Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" });
    const busy = new UpstreamProxyError("the upstream proxy answered HTTP 503", { status: 503 });
    let calls = 0;
    const l = launch([], { listed: true, checkError: () => (++calls % 2 === 0 ? busy : refused) });
    await expect(l.manager.start()).resolves.toBeNull();
    expect(l.manager.recovery()).toMatchObject({ base: fakeLease(1), fault: "timeout" });
  });

  it("fails a launch whose check error names no code and no status", async () => {
    const l = launch([], { listed: true, checkError: new Error("proxy layer: response body was not valid JSON") });
    await expect(l.manager.start()).rejects.toThrow(/not valid JSON/);
    expect(l.recoveries).toEqual([]);
  });

  it("fails a launch with no stored lease while the network is down", async () => {
    const l = launch([dnsError(), dnsError(), dnsError()], { stored: null });
    await expect(l.manager.start()).rejects.toThrow(/no working lease after 3 attempts/);
    expect(l.manager.state()).toBe("fail");
    expect(l.recoveries).toEqual([]);
  });

  it("fails a launch whose stored lease meets rejected credentials", async () => {
    const l = launch([], { listed: true, checkError: authError() });
    await expect(l.manager.start()).rejects.toThrow(/HTTP 407/);
    expect(l.manager.state()).toBe("fail");
    expect(l.recoveries).toEqual([]);
  });

  it("fails a launch when a later try gets rejected credentials", async () => {
    let calls = 0;
    const l = launch([], { listed: true, checkError: () => (++calls === 1 ? timeoutError() : authError()) });
    await expect(l.manager.start()).rejects.toThrow(/HTTP 407/);
    expect(l.recoveries).toEqual([]);
  });

  it("fails a launch when the source no longer lists the stored address", async () => {
    const l = launch([fakeLease(2), fakeLease(3), fakeLease(4)], { listed: false });
    await expect(l.manager.start()).rejects.toThrow(/no working lease after 3 attempts/);
    expect(l.source.renewals[0]).toEqual({ lease: fakeLease(1), fault: "timeout" });
    expect(l.recoveries).toEqual([]);
  });

  it("fails a launch when the move off a dropped address finds a full pool", async () => {
    const full = new Error("webshare Default: no free address in SE; 3 leases hold 3 addresses at 1 per address");
    const l = launch([full, full, full], { listed: false });
    await expect(l.manager.start()).rejects.toThrow(/no free address/);
    expect(l.recoveries).toEqual([]);
  });

  it("fails a launch whose fresh candidate exits in another country", async () => {
    const l = launch([fakeLease(2), fakeLease(3), fakeLease(4)], { policy: { recovery: AT_LAUNCH } });
    const manager = createLeaseManager({
      source: l.source,
      request: { profileId: "p1", country: "US", params: {} },
      policy: { ...DEFAULT_LEASE_POLICY, recovery: AT_LAUNCH },
      storedLease: fakeLease(1),
      clock: l.clock,
      sleep: async () => undefined,
      check: async (lease) => {
        if (lease.port === 1) throw timeoutError();
        return { exitIp: `exit-${lease.port}`, country: "DE" };
      },
    });
    await expect(manager.start()).rejects.toThrow(/exit country DE differs/);
    expect(manager.state()).toBe("fail");
  });

  it("fails as before when recovery at launch is off", async () => {
    const l = launch([], { listed: true, policy: { onFault: "same", recovery: { ...AT_LAUNCH, atLaunch: false } } });
    await expect(l.manager.start()).rejects.toThrow(/no working lease after 3 attempts/);
    expect(l.events.at(-1)).toMatchObject({ fault: "acquire_failed", storedKept: true });
  });

  it("fails as before when recovery itself is off", async () => {
    const l = launch([], { listed: true, policy: { onFault: "same", recovery: { ...AT_LAUNCH, enabled: false } } });
    await expect(l.manager.start()).rejects.toThrow(/no working lease after 3 attempts/);
    expect(l.recoveries).toEqual([]);
  });

  it("stop during a launch recovery fires nothing later", async () => {
    const l = launch([], { listed: true });
    await l.manager.start();
    l.manager.stop();
    l.restore();
    l.clock.advance(10 * 60 * SECOND);
    await settle();
    expect(l.clock.pending()).toEqual([]);
    expect(l.events).toHaveLength(1);
  });
});

describe("failureFaultOf", () => {
  it("reads network, timeout, connect_failed and unavailable, also through a cause", () => {
    expect(failureFaultOf(dnsError())).toBe("network");
    expect(failureFaultOf(new TypeError("fetch failed", { cause: dnsError() }))).toBe("network");
    expect(failureFaultOf(timeoutError())).toBe("timeout");
    expect(failureFaultOf(Object.assign(new Error("connect"), { code: "UND_ERR_CONNECT_TIMEOUT" }))).toBe("timeout");
    expect(failureFaultOf(new DOMException("The operation timed out.", "TimeoutError"))).toBe("timeout");
    expect(failureFaultOf(Object.assign(new Error("refused"), { code: "ECONNREFUSED" }))).toBe("connect_failed");
    expect(failureFaultOf(new UpstreamProxyError("busy", { status: 503 }))).toBe("unavailable");
  });

  it("reads rejected credentials, and null for a site status or an error that names nothing", () => {
    expect(failureFaultOf(authError())).toBe("auth_rejected");
    expect(failureFaultOf(Object.assign(new Error("checked"), { status: 407 }))).toBe("auth_rejected");
    expect(failureFaultOf(new UpstreamProxyError("bad gateway", { status: 502 }))).toBeNull();
    expect(failureFaultOf(new Error("no free address"))).toBeNull();
  });
});
