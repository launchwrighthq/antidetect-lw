import { describe, expect, it } from "vitest";
import { createLeaseManager } from "../src/lease/leaseManager.ts";
import { UpstreamProxyError } from "../src/upstreamTunnel.ts";
import {
  DEFAULT_LEASE_POLICY,
  type Lease,
  type LeaseCheckResult,
  type LeaseEvent,
  type LeaseManager,
  type LeaseManagerDeps,
  type LeasePolicy,
  type LeaseRecoveryState,
} from "../src/lease/types.ts";
import { createFakeClock, createFakeSource, fakeLease, type FakeClock, type FakeSource, type SourceStep } from "./support/leaseFakes.ts";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const START = 1_000_000;
const RECOVERY = { enabled: true, firstSeconds: 30, maxSeconds: 300 };
const PINNED: Partial<LeasePolicy> = { onFault: "same", recovery: RECOVERY };

interface Harness {
  source: FakeSource;
  clock: FakeClock;
  events: LeaseEvent[];
  sleeps: number[];
  recoveries: Array<LeaseRecoveryState | null>;
  checks: Lease[];
  validity: Lease[];
  manager: LeaseManager;
  // Starts the outage.
  cut(): void;
}

interface Outage {
  // After cut(), the check and stillValid throw error until the clock reaches end.
  end: number;
  error: Error;
  // Only this port is down. Absent: every port.
  port?: number;
  // The answer of stillValid outside the outage. Absent: the source has no stillValid.
  listed?: boolean;
}

function harness(steps: SourceStep[], policy: Partial<LeasePolicy>, outage: Outage): Harness {
  const clock = createFakeClock(START);
  const events: LeaseEvent[] = [];
  const sleeps: number[] = [];
  const recoveries: Array<LeaseRecoveryState | null> = [];
  const checks: Lease[] = [];
  const validity: Lease[] = [];
  const source = createFakeSource(steps);
  let active = false;
  const down = (lease: Lease): boolean =>
    active && clock.now() < outage.end && (outage.port === undefined || lease.port === outage.port);
  const listed = outage.listed;
  if (listed !== undefined) {
    source.stillValid = async (lease) => {
      validity.push(lease);
      if (down(lease)) throw outage.error;
      return listed;
    };
  }
  const deps: LeaseManagerDeps = {
    source,
    request: { profileId: "p1", params: {} },
    policy: { ...DEFAULT_LEASE_POLICY, ...policy },
    clock,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    check: async (lease): Promise<LeaseCheckResult> => {
      checks.push(lease);
      if (down(lease)) throw outage.error;
      return { exitIp: `exit-${lease.port}`, country: null };
    },
    onEvent: (event) => {
      events.push(event);
    },
    onRecovery: (state) => {
      recoveries.push(state);
    },
  };
  const cut = (): void => {
    active = true;
  };
  return { source, clock, events, sleeps, recoveries, checks, validity, manager: createLeaseManager(deps), cut };
}

const timeoutError = (): Error =>
  new UpstreamProxyError("the upstream proxy 127.0.0.1:1 timed out", { code: "ETIMEDOUT" });
const dnsError = (): Error =>
  Object.assign(new Error("getaddrinfo EAI_AGAIN proxy.webshare.io"), { code: "EAI_AGAIN" });

// Every round runs on microtasks only, so one macrotask turn ends it.
const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

// Advances the clock by ms, firing each timer at its time and letting its round end.
// observe runs after each step.
async function runFor(h: Harness, ms: number, observe: () => void = () => undefined): Promise<void> {
  const end = h.clock.now() + ms;
  await settle();
  observe();
  for (;;) {
    const next = Math.min(...h.clock.pending());
    if (!(next <= end)) break;
    h.clock.advance(next - h.clock.now());
    await settle();
    observe();
  }
  h.clock.advance(end - h.clock.now());
  await settle();
  observe();
}

async function startedPinned(outage: Outage, steps: SourceStep[] = [], policy: Partial<LeasePolicy> = PINNED): Promise<Harness> {
  const h = harness([fakeLease(1), ...steps], policy, outage);
  await h.manager.start();
  h.cut();
  return h;
}

describe("lease recovery", () => {
  it("returns the same address after a 20-minute outage, with one start and one recovered event", async () => {
    const h = await startedPinned({ end: START + 20 * MINUTE, error: timeoutError(), listed: true });
    await expect(h.manager.fault("timeout", "the relay connect timed out")).resolves.toBeNull();
    expect(h.manager.state()).toBe("recovering");
    expect(h.manager.recovery()).toMatchObject({ since: START, nextAttemptAt: START + 30 * SECOND, base: fakeLease(1), fault: "timeout" });

    const currents: Array<Lease | null> = [];
    await runFor(h, 20 * MINUTE - 1, () => currents.push(h.manager.current()));
    expect(currents.every((current) => current === null)).toBe(true);
    expect(h.manager.state()).toBe("recovering");

    await runFor(h, RECOVERY.maxSeconds * SECOND);
    expect(h.manager.current()).toEqual(fakeLease(1));
    expect(h.manager.state()).toBe("ok");
    expect(h.manager.recovery()).toBeNull();
    expect(h.source.renewals).toEqual([]);
    expect(h.events.map((event) => event.fault)).toEqual(["acquired", "timeout", "recovered"]);
    const [, failed, recovered] = h.events;
    expect(failed).toMatchObject({ fromExit: "exit-1", toExit: null });
    expect(failed!.message).toContain("the relay connect timed out; the fake source gave no working lease after 3 attempts");
    expect(recovered).toMatchObject({ fromExit: "exit-1", toExit: "exit-1" });
    expect(recovered!.message).toMatch(/^the lease recovered after \d+ s of outage$/);
    expect(h.recoveries.at(0)).toMatchObject({ since: START });
    expect(h.recoveries.at(-1)).toBeNull();
    expect(h.clock.pending()).toEqual([]);
  });

  it("doubles the gap after each failed round up to maxSeconds", async () => {
    const h = await startedPinned({ end: Number.POSITIVE_INFINITY, error: timeoutError(), listed: true });
    await h.manager.fault("timeout");
    await runFor(h, 20 * MINUTE);
    const times = h.recoveries.map((state) => state!.nextAttemptAt);
    const gaps = times.map((at, index) => at - (index === 0 ? START : times[index - 1]!));
    expect(gaps.slice(0, 6)).toEqual([30, 60, 120, 240, 300, 300].map((seconds) => seconds * SECOND));
    expect(h.events.map((event) => event.fault)).toEqual(["acquired", "timeout"]);
  });

  it("with recovery off fails closed for good, as today", async () => {
    const h = await startedPinned(
      { end: Number.POSITIVE_INFINITY, error: timeoutError(), listed: true },
      [],
      { onFault: "same", recovery: { ...RECOVERY, enabled: false } },
    );
    await expect(h.manager.fault("timeout")).resolves.toBeNull();
    expect(h.manager.state()).toBe("fail");
    expect(h.manager.recovery()).toBeNull();
    expect(h.clock.pending()).toEqual([]);
    const checks = h.checks.length;
    await runFor(h, 60 * MINUTE);
    h.manager.wake();
    await settle();
    expect(h.checks).toHaveLength(checks);
    expect(h.recoveries).toEqual([]);
    expect(h.events.map((event) => event.fault)).toEqual(["acquired", "timeout"]);
  });

  it("counts no try, calls no renew and keeps the lease through 10 minutes of EAI_AGAIN", async () => {
    const h = await startedPinned({ end: START + 10 * MINUTE, error: dnsError(), listed: true });
    await expect(h.manager.fault("network")).resolves.toBeNull();
    expect(h.sleeps).toEqual([]);
    expect(h.events.at(-1)!.message).toContain("network fault of this host: getaddrinfo EAI_AGAIN");
    await runFor(h, 10 * MINUTE + RECOVERY.maxSeconds * SECOND);
    expect(h.manager.current()).toEqual(fakeLease(1));
    expect(h.sleeps).toEqual([]);
    expect(h.source.renewals).toEqual([]);
    expect(h.events.map((event) => event.fault)).toEqual(["acquired", "network", "recovered"]);
  });

  it("ends a round on a network error of the check without stillValid", async () => {
    const h = await startedPinned({ end: START + MINUTE, error: dnsError() });
    await h.manager.fault("timeout");
    expect([h.sleeps, h.checks.length]).toEqual([[], 2]);
    await runFor(h, 2 * MINUTE);
    expect(h.manager.current()).toEqual(fakeLease(1));
  });

  it("with recovery off counts a network error as a try", async () => {
    const h = await startedPinned({ end: Number.POSITIVE_INFINITY, error: dnsError(), listed: true }, [], { onFault: "same" });
    await h.manager.fault("timeout");
    expect(h.sleeps).toEqual([1000, 2000]);
    expect(h.manager.state()).toBe("fail");
  });

  it("keeps a network error of start a launch failure", async () => {
    const h = harness([dnsError(), dnsError(), dnsError()], PINNED, { end: 0, error: dnsError() });
    await expect(h.manager.start()).rejects.toThrow(/no working lease after 3 attempts: getaddrinfo EAI_AGAIN/);
    expect([h.manager.state(), h.sleeps]).toEqual(["fail", [1000, 2000]]);
  });

  it("enters recovery when every renewal of a next-address lease fails", async () => {
    const h = await startedPinned({ end: 0, error: timeoutError() }, [new Error("503"), new Error("503"), new Error("503"), fakeLease(2)], {
      recovery: RECOVERY,
    });
    await h.manager.fault("timeout");
    expect(h.manager.state()).toBe("recovering");
    await runFor(h, 30 * SECOND);
    expect(h.manager.current()).toEqual(fakeLease(2));
    expect(h.source.renewals.map((renewal) => [renewal.lease.port, renewal.fault])).toEqual([
      [1, "timeout"],
      [1, "timeout"],
      [1, "timeout"],
      [1, "timeout"],
    ]);
    expect(h.events.at(-1)).toMatchObject({ fault: "recovered", fromExit: "exit-1", toExit: "exit-2" });
  });
});

describe("pinned lease", () => {
  it("checks the same address again after one timeout and calls no renew", async () => {
    const h = await startedPinned({ end: 0, error: timeoutError(), listed: true });
    await expect(h.manager.fault("timeout")).resolves.toEqual(fakeLease(1));
    expect(h.source.renewals).toEqual([]);
    expect(h.validity).toEqual([fakeLease(1)]);
    expect(h.events.at(-1)).toMatchObject({ fault: "timeout", fromExit: "exit-1", toExit: "exit-1" });
  });

  it("renews once when the address is gone from the list", async () => {
    const h = await startedPinned({ end: 0, error: timeoutError(), listed: false }, [fakeLease(2)]);
    await expect(h.manager.fault("connect_failed")).resolves.toEqual(fakeLease(2));
    expect(h.source.renewals).toEqual([{ lease: fakeLease(1), fault: "connect_failed" }]);
    expect(h.validity).toHaveLength(1);
  });

  it("keeps the address when the list read fails, and asks once per round", async () => {
    const h = await startedPinned({ end: 0, error: timeoutError() });
    const asked: Lease[] = [];
    h.source.stillValid = async (lease) => {
      asked.push(lease);
      throw new Error("webshare list: HTTP 500");
    };
    await expect(h.manager.fault("timeout")).resolves.toEqual(fakeLease(1));
    expect([asked.length, h.source.renewals, h.sleeps]).toEqual([1, [], [1000]]);
  });

  it.each(["country_mismatch", "reputation", "auth_rejected", "manual"] as const)(
    "renews on %s without asking stillValid",
    async (fault) => {
      const h = await startedPinned({ end: 0, error: timeoutError(), listed: true }, [fakeLease(2)]);
      const next = fault === "manual" ? h.manager.renewNow() : h.manager.fault(fault);
      await expect(next).resolves.toEqual(fakeLease(2));
      expect(h.source.renewals).toEqual([{ lease: fakeLease(1), fault }]);
      expect(h.validity).toEqual([]);
    },
  );

  it("renews from the candidate after a gate rejection of the same address", async () => {
    const h = harness([fakeLease(1), fakeLease(2)], PINNED, { end: 0, error: timeoutError(), listed: true });
    let gated = false;
    const manager = createLeaseManager({
      source: h.source,
      request: { profileId: "p1", params: {} },
      policy: { ...DEFAULT_LEASE_POLICY, ...PINNED },
      clock: h.clock,
      sleep: async () => undefined,
      check: async (lease) => ({ exitIp: `exit-${lease.port}`, country: null, rejected: gated && lease.port === 1 ? "blocked" : null }),
    });
    await manager.start();
    gated = true;
    await expect(manager.fault("timeout")).resolves.toEqual(fakeLease(2));
    expect(h.source.renewals).toEqual([{ lease: fakeLease(1), fault: "reputation" }]);
  });
});

describe("recovery controls", () => {
  const down = (): Outage => ({ end: Number.POSITIVE_INFINITY, error: timeoutError(), listed: true });

  it("stop during recovery leaves no timer and fires nothing later", async () => {
    const h = await startedPinned(down());
    await h.manager.fault("timeout");
    const seen = { checks: h.checks.length, recoveries: h.recoveries.length, events: h.events.length };
    h.manager.stop();
    expect(h.clock.pending()).toEqual([]);
    await runFor(h, 60 * MINUTE);
    h.manager.wake();
    await settle();
    expect({ checks: h.checks.length, recoveries: h.recoveries.length, events: h.events.length }).toEqual(seen);
  });

  it("wake starts at most one round per gap and leaves the timer as it is", async () => {
    const h = await startedPinned(down());
    h.manager.wake();
    await settle();
    expect(h.validity).toHaveLength(0);
    await h.manager.fault("timeout");
    const rounds = (): number => h.validity.length - 1;
    const nextAt = h.manager.recovery()!.nextAttemptAt;

    h.manager.wake();
    await settle();
    expect(rounds()).toBe(1);
    expect(h.manager.recovery()!.nextAttemptAt).toBe(nextAt);
    h.manager.wake();
    await runFor(h, 29 * SECOND, () => h.manager.wake());
    expect(rounds()).toBe(1);

    await runFor(h, SECOND);
    expect(rounds()).toBe(2);
    h.manager.wake();
    await settle();
    expect(rounds()).toBe(2);
    await runFor(h, 30 * SECOND);
    h.manager.wake();
    await settle();
    expect(rounds()).toBe(3);
    expect(h.recoveries).toHaveLength(2);
    expect(h.events.map((event) => event.fault)).toEqual(["acquired", "timeout"]);
  });

  it("a fault while recovering returns null and starts nothing", async () => {
    const h = await startedPinned(down());
    await h.manager.fault("timeout");
    const checks = h.checks.length;
    await expect(h.manager.fault("auth_rejected")).resolves.toBeNull();
    expect(h.checks).toHaveLength(checks);
    expect(h.source.renewals).toEqual([]);
  });

  it("a manual renew during recovery moves to another address and ends recovery", async () => {
    const h = await startedPinned({ ...down(), port: 1 }, [fakeLease(2)]);
    await h.manager.fault("timeout");
    await expect(h.manager.renewNow()).resolves.toEqual(fakeLease(2));
    expect(h.manager.state()).toBe("ok");
    expect(h.manager.recovery()).toBeNull();
    expect(h.source.renewals).toEqual([{ lease: fakeLease(1), fault: "manual" }]);
    expect(h.events.at(-1)).toEqual({ at: START, fault: "manual", fromExit: "exit-1", toExit: "exit-2" });
    expect(h.recoveries.at(-1)).toBeNull();
    expect(h.clock.pending()).toEqual([]);
  });

  it("a failed manual renew stays recovering and resets the gap", async () => {
    const h = await startedPinned(down(), [new Error("503"), new Error("503"), new Error("503")]);
    await h.manager.fault("timeout");
    await runFor(h, 30 * SECOND);
    expect(h.manager.recovery()!.nextAttemptAt).toBe(START + 90 * SECOND);
    await expect(h.manager.renewNow()).resolves.toBeNull();
    expect(h.manager.state()).toBe("recovering");
    expect(h.manager.recovery()!.nextAttemptAt).toBe(START + 60 * SECOND);
    expect(h.clock.pending()).toEqual([START + 60 * SECOND]);
    expect(h.source.renewals.map((renewal) => renewal.fault)).toEqual(["manual", "manual", "manual"]);
  });
});

describe("recovery policy", () => {
  it.each([
    [{ enabled: true, firstSeconds: -1, maxSeconds: 10 }, /policy.recovery.firstSeconds must be 0 or more, got -1/],
    [{ enabled: true, firstSeconds: 30, maxSeconds: 10 }, /policy.recovery.maxSeconds must be policy.recovery.firstSeconds \(30\) or more, got 10/],
  ])("refuses %o", (recovery, message) => {
    expect(() => harness([], { recovery }, { end: 0, error: timeoutError() })).toThrow(message);
  });
});

describe("a network fault with onFault next", () => {
  it("keeps the address: no renew for the network fault, and the same lease after the outage", async () => {
    const h = await startedPinned({ end: START + 10 * MINUTE, error: dnsError() }, [], { recovery: RECOVERY });
    await expect(h.manager.fault("network")).resolves.toBeNull();
    expect(h.manager.recovery()).toMatchObject({ fault: "network", base: fakeLease(1) });
    await runFor(h, 10 * MINUTE + RECOVERY.maxSeconds * SECOND);
    expect(h.manager.current()).toEqual(fakeLease(1));
    expect(h.source.renewals).toEqual([]);
  });

  it("recovers a timeout renewal that met the network on the same lease", async () => {
    const h = await startedPinned({ end: START + 10 * MINUTE, error: dnsError() }, [dnsError()], { recovery: RECOVERY });
    await h.manager.fault("timeout");
    expect(h.source.renewals).toEqual([{ lease: fakeLease(1), fault: "timeout" }]);
    expect(h.manager.recovery()).toMatchObject({ fault: "network" });
    await runFor(h, 10 * MINUTE + RECOVERY.maxSeconds * SECOND);
    expect(h.manager.current()).toEqual(fakeLease(1));
    expect(h.source.renewals).toHaveLength(1);
  });
});

describe("a launch on a stored pinned lease", () => {
  function launch(policy: Partial<LeasePolicy>, checkError: Error, listed: boolean) {
    const source = createFakeSource([fakeLease(2)]);
    source.stillValid = async () => listed;
    const events: LeaseEvent[] = [];
    const manager = createLeaseManager({
      source,
      request: { profileId: "p1", params: {} },
      policy: { ...DEFAULT_LEASE_POLICY, ...policy },
      storedLease: fakeLease(1),
      clock: createFakeClock(START),
      sleep: async () => undefined,
      check: async (lease) => {
        if (lease.port === 1) throw checkError;
        return { exitIp: `exit-${lease.port}`, country: null };
      },
      onEvent: (event) => {
        events.push(event);
      },
    });
    return { source, events, manager };
  }

  it("tries the stored address again on a failed check, and keeps it when the launch fails", async () => {
    const l = launch({ onFault: "same" }, timeoutError(), true);
    await expect(l.manager.start()).rejects.toThrow("gave no working lease after 3 attempts");
    expect(l.source.acquires).toEqual([]);
    expect(l.source.renewals).toEqual([]);
    expect(l.events.at(-1)).toMatchObject({ fault: "acquire_failed", storedKept: true });
  });

  it("moves when the source no longer lists the stored address", async () => {
    const l = launch({ onFault: "same" }, timeoutError(), false);
    await expect(l.manager.start()).resolves.toEqual(fakeLease(2));
    expect(l.source.renewals).toEqual([{ lease: fakeLease(1), fault: "timeout" }]);
  });

  it("keeps the stored address on a network fault at launch with onFault next", async () => {
    const l = launch({}, dnsError(), true);
    await expect(l.manager.start()).rejects.toThrow();
    expect(l.source.acquires).toEqual([]);
    expect(l.source.renewals).toEqual([]);
    expect(l.events.at(-1)).toMatchObject({ fault: "acquire_failed", storedKept: true });
  });

  it("acquires as today on a failed check with onFault next", async () => {
    const l = launch({}, timeoutError(), true);
    await expect(l.manager.start()).resolves.toEqual(fakeLease(2));
    expect(l.source.acquires).toHaveLength(1);
    expect(l.events.at(-1)).toMatchObject({ fault: "acquired" });
  });
});
