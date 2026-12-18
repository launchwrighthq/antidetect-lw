import { describe, expect, it } from "vitest";
import { createLeaseManager } from "../src/lease/leaseManager.ts";
import { ScriptTimeoutError } from "../src/script/errors.ts";
import {
  DEFAULT_LEASE_POLICY,
  type Lease,
  type LeaseCheckResult,
  type LeaseEvent,
  type LeaseManagerDeps,
  type LeasePolicy,
} from "../src/lease/types.ts";
import {
  createFakeClock,
  createFakeSource,
  fakeLease,
  type FakeClock,
  type FakeSource,
  type SourceStep,
} from "./support/leaseFakes.ts";

const MINUTE = 60_000;

interface Harness {
  source: FakeSource;
  clock: FakeClock;
  events: LeaseEvent[];
  sleeps: number[];
  leases: Array<{ lease: Lease; exitIp: string | null }>;
  deps: LeaseManagerDeps;
}

function harness(steps: SourceStep[], overrides: Partial<LeaseManagerDeps> = {}, policy: Partial<LeasePolicy> = {}): Harness {
  const clock = createFakeClock(1_000_000);
  const events: LeaseEvent[] = [];
  const sleeps: number[] = [];
  const leases: Array<{ lease: Lease; exitIp: string | null }> = [];
  const source = createFakeSource(steps);
  const deps: LeaseManagerDeps = {
    source,
    request: { profileId: "p1", params: {} },
    policy: { ...DEFAULT_LEASE_POLICY, ...policy },
    clock,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    onEvent: (event) => {
      events.push(event);
    },
    onLease: (lease, exitIp) => {
      leases.push({ lease, exitIp });
    },
    ...overrides,
  };
  return { source, clock, events, sleeps, leases, deps };
}

// The check reports the lease port as the exit and the country of the lease.
const portCheck = async (lease: Lease): Promise<LeaseCheckResult> => ({
  exitIp: `exit-${lease.port}`,
  country: lease.country ?? null,
});

describe("createLeaseManager start", () => {
  it("reuses an unexpired stored lease and runs the check on it", async () => {
    const stored = fakeLease(1, { expiresAt: 1_000_000 + 30 * MINUTE });
    const checked: Lease[] = [];
    const h = harness([], {
      storedLease: stored,
      check: async (lease) => {
        checked.push(lease);
        return portCheck(lease);
      },
    });
    const manager = createLeaseManager(h.deps);
    await expect(manager.start()).resolves.toBe(stored);
    expect(checked).toEqual([stored]);
    expect(manager.current()).toBe(stored);
    expect(h.events).toEqual([{ at: 1_000_000, fault: "reused", fromExit: null, toExit: "exit-1" }]);
    expect(h.leases).toEqual([{ lease: stored, exitIp: "exit-1" }]);
  });

  it("reuses a stored lease with no expiresAt", async () => {
    const stored = fakeLease(1);
    const h = harness([], { storedLease: stored });
    await expect(createLeaseManager(h.deps).start()).resolves.toBe(stored);
    expect(h.events[0]!.fault).toBe("reused");
  });

  it("acquires when the stored lease expires inside the lead time", async () => {
    const fresh = fakeLease(2);
    const h = harness([fresh], { storedLease: fakeLease(1, { expiresAt: 1_000_000 + 59_000 }) });
    await expect(createLeaseManager(h.deps).start()).resolves.toBe(fresh);
    expect(h.events.map((event) => event.fault)).toEqual(["acquired"]);
  });

  it("acquires a fresh lease with onLaunch fresh", async () => {
    const fresh = fakeLease(2);
    const h = harness([fresh], { storedLease: fakeLease(1) }, { onLaunch: "fresh" });
    await expect(createLeaseManager(h.deps).start()).resolves.toBe(fresh);
  });

  it("acquires when the stored lease fails its check, and records why", async () => {
    const fresh = fakeLease(2, { country: "US" });
    const h = harness([fresh], {
      storedLease: fakeLease(1, { country: "DE" }),
      request: { profileId: "p1", country: "US", params: {} },
      check: portCheck,
    });
    await expect(createLeaseManager(h.deps).start()).resolves.toBe(fresh);
    expect(h.events).toHaveLength(1);
    expect(h.events[0]).toMatchObject({ fault: "acquired", toExit: "exit-2" });
    expect(h.events[0]!.message).toContain("the exit country DE differs from the requested US");
  });

  it("throws and fails closed when every acquire attempt fails", async () => {
    const h = harness([new Error("gateway down"), new Error("gateway down"), new Error("gateway down")]);
    const manager = createLeaseManager(h.deps);
    await expect(manager.start()).rejects.toThrow(/no working lease after 3 attempts: gateway down/);
    expect(manager.state()).toBe("fail");
    expect(manager.current()).toBeNull();
    expect(h.sleeps).toEqual([1000, 2000]);
    expect(h.events).toHaveLength(1);
    expect(h.events[0]).toMatchObject({ fault: "acquire_failed", fromExit: null, toExit: null });
    expect(h.events[0]!.message).toContain("gateway down");
  });

  it("refuses a policy with no attempts", () => {
    const h = harness([], {}, { maxAttempts: 0 });
    expect(() => createLeaseManager(h.deps)).toThrow(/policy.maxAttempts must be an integer of 1 or more, got 0/);
  });
});

describe("createLeaseManager renewal", () => {
  it("renews leadSeconds before expiresAt with the fault expired", async () => {
    const first = fakeLease(1, { expiresAt: 1_000_000 + 10 * MINUTE });
    const second = fakeLease(2);
    const h = harness([first, second], { check: portCheck });
    const manager = createLeaseManager(h.deps);
    await manager.start();
    expect(h.clock.pending()).toEqual([1_000_000 + 10 * MINUTE - 60_000]);

    h.clock.advance(10 * MINUTE - 60_001);
    expect(h.source.renewals).toHaveLength(0);
    h.clock.advance(1);
    await waitFor(() => manager.current() === second);
    const renewals = h.source.renewals;
    expect(renewals).toEqual([{ lease: first, fault: "expired" }]);
    expect(h.events.at(-1)).toEqual({ at: 1_000_000 + 9 * MINUTE, fault: "expired", fromExit: "exit-1", toExit: "exit-2" });
    expect(h.clock.pending()).toEqual([]);
  });

  it("re-arms a timer past the setTimeout range instead of renewing early", async () => {
    const days30 = 30 * 24 * 60 * MINUTE;
    const h = harness([fakeLease(1, { expiresAt: 1_000_000 + days30 })]);
    const manager = createLeaseManager(h.deps);
    await manager.start();
    expect(h.clock.pending()).toEqual([1_000_000 + 2 ** 31 - 1]);
    h.clock.advance(2 ** 31 - 1);
    expect(h.clock.pending()).toEqual([1_000_000 + days30 - 60_000]);
    expect(h.source.renewals).toHaveLength(0);
  });

  it("retries a failed renewal 1 s and 2 s apart and keeps the third result", async () => {
    const first = fakeLease(1);
    const third = fakeLease(3);
    const h = harness([first, new Error("503"), null, third]);
    const manager = createLeaseManager(h.deps);
    await manager.start();
    await expect(manager.fault("auth_rejected", "HTTP 407")).resolves.toBe(third);
    expect(h.sleeps).toEqual([1000, 2000]);
    expect(manager.state()).toBe("ok");
    expect(h.events.at(-1)).toMatchObject({ fault: "auth_rejected", message: "HTTP 407" });
  });

  it("fails closed after maxAttempts failed renewals", async () => {
    const h = harness([fakeLease(1), null, new Error("refused"), null], { check: portCheck });
    const manager = createLeaseManager(h.deps);
    await manager.start();
    await expect(manager.fault("unavailable")).resolves.toBeNull();
    expect(manager.state()).toBe("fail");
    expect(manager.current()).toBeNull();
    expect(h.sleeps).toEqual([1000, 2000]);
    const last = h.events.at(-1)!;
    expect(last).toMatchObject({ fault: "unavailable", fromExit: "exit-1", toExit: null });
    expect(last.message).toContain("no working lease after 3 attempts");
  });

  it("renews again with country_mismatch when the new exit is in another country", async () => {
    const first = fakeLease(1, { country: "US" });
    const wrong = fakeLease(2, { country: "DE" });
    const right = fakeLease(3, { country: "US" });
    const h = harness([first, wrong, right], {
      request: { profileId: "p1", country: "US", params: {} },
      check: portCheck,
    });
    const manager = createLeaseManager(h.deps);
    await manager.start();
    await expect(manager.renewNow()).resolves.toBe(right);
    const renewals = h.source.renewals;
    expect(renewals).toEqual([
      { lease: first, fault: "manual" },
      { lease: wrong, fault: "country_mismatch" },
    ]);
    expect(h.events.at(-1)).toMatchObject({ fault: "manual", fromExit: "exit-1", toExit: "exit-3" });
  });

  it("renews again with timeout when a script renew runs past its limit", async () => {
    const first = fakeLease(1);
    const fresh = fakeLease(2);
    const h = harness([first, new ScriptTimeoutError("renew ran past its 2000 ms limit"), fresh]);
    const manager = createLeaseManager(h.deps);
    await manager.start();
    await expect(manager.fault("auth_rejected")).resolves.toBe(fresh);
    expect(h.source.renewals).toEqual([
      { lease: first, fault: "auth_rejected" },
      { lease: first, fault: "timeout" },
    ]);
  });

  it("treats a country mismatch after acquire as a failed attempt", async () => {
    const h = harness([fakeLease(1, { country: "DE" }), fakeLease(2, { country: "US" })], {
      request: { profileId: "p1", country: "us", params: {} },
      check: portCheck,
    });
    const lease = await createLeaseManager(h.deps).start();
    expect(lease?.port).toBe(2);
    expect(h.source.renewals[0]!.fault).toBe("country_mismatch");
  });

  it("coalesces faults that arrive while a renewal runs", async () => {
    const second = fakeLease(2);
    const h = harness([fakeLease(1), second]);
    const manager = createLeaseManager(h.deps);
    await manager.start();
    const renew = h.source.renew.bind(h.source);
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    h.source.renew = async (lease, fault, request) => {
      await gate;
      return renew(lease, fault, request);
    };
    const one = manager.fault("auth_rejected");
    const two = manager.fault("timeout");
    expect(two).toBe(one);
    release();
    await expect(one).resolves.toBe(second);
    expect(h.source.renewals).toEqual([{ lease: fakeLease(1), fault: "auth_rejected" }]);
    expect(h.events.filter((event) => event.fault !== "acquired")).toHaveLength(1);
  });

  it("acquires on a fault when no lease is current", async () => {
    const fresh = fakeLease(9);
    const h = harness([fakeLease(1), null, null, null, fresh]);
    const manager = createLeaseManager(h.deps);
    await manager.start();
    await manager.fault("connect_failed");
    expect(manager.current()).toBeNull();
    await expect(manager.renewNow()).resolves.toBe(fresh);
    expect(h.source.acquires).toHaveLength(2);
    expect(manager.state()).toBe("ok");
    expect(h.events.at(-1)).toMatchObject({ fault: "manual", fromExit: null });
  });

  it("stop clears the expiry timer", async () => {
    const h = harness([fakeLease(1, { expiresAt: 1_000_000 + 10 * MINUTE })]);
    const manager = createLeaseManager(h.deps);
    await manager.start();
    manager.stop();
    expect(h.clock.pending()).toEqual([]);
  });

  it.each([
    ["passes", true],
    ["fails", false],
  ])("a stop during a renewal whose check %s leaves no lease, no event and no new attempt", async (_name, passes) => {
    let finish = (): void => {};
    let held = false;
    const h = harness([fakeLease(1), fakeLease(2), fakeLease(3)], {
      check: async (lease) => {
        if (held) await new Promise<void>((resolve) => (finish = resolve));
        if (held && !passes) throw new Error("the exit does not answer");
        return portCheck(lease);
      },
    });
    const manager = createLeaseManager(h.deps);
    await manager.start();
    const before = { events: h.events.length, leases: h.leases.length };
    held = true;
    const renewal = manager.renewNow();
    await new Promise((resolve) => setImmediate(resolve));
    manager.stop();
    finish();
    await expect(renewal).resolves.toBeNull();
    expect({ events: h.events.length, leases: h.leases.length }).toEqual(before);
    expect(h.source.renewals).toHaveLength(1);
  });

  it("a stop before or during a start ends the start", async () => {
    const early = harness([fakeLease(1)]);
    const stopped = createLeaseManager(early.deps);
    stopped.stop();
    await expect(stopped.start()).rejects.toThrow("stopped");
    expect(early.source.acquires).toHaveLength(0);

    const late = harness([null, fakeLease(1)], { sleep: async () => manager.stop() });
    const manager = createLeaseManager(late.deps);
    await expect(manager.start()).rejects.toThrow("stopped");
    expect(late.source.acquires).toHaveLength(1);
    expect([late.leases, late.events]).toEqual([[], []]);
  });
});

describe("createLeaseManager exit gate", () => {
  // Port 1 and 3 fail the gate; every other lease passes.
  const gatedCheck = async (lease: Lease): Promise<LeaseCheckResult> => ({
    ...(await portCheck(lease)),
    rejected: lease.port === 1 || lease.port === 3 ? "google: 302 to /sorry/index" : null,
  });

  it("renews a rejected acquire with the fault reputation", async () => {
    const h = harness([fakeLease(1), fakeLease(2)], { check: gatedCheck });
    await expect(createLeaseManager(h.deps).start()).resolves.toEqual(fakeLease(2));
    expect(h.source.renewals).toEqual([{ lease: fakeLease(1), fault: "reputation" }]);
    expect(h.events).toEqual([
      { at: 1_000_000, fault: "reputation", fromExit: "exit-1", toExit: null, message: "google: 302 to /sorry/index" },
      { at: 1_000_000, fault: "acquired", fromExit: null, toExit: "exit-2" },
    ]);
  });

  it("renews a rejected renewal again with reputation", async () => {
    const h = harness([fakeLease(2), fakeLease(3), fakeLease(4)], { check: gatedCheck });
    const manager = createLeaseManager(h.deps);
    await manager.start();
    await expect(manager.fault("auth_rejected", "HTTP 407")).resolves.toEqual(fakeLease(4));
    expect(h.source.renewals).toEqual([
      { lease: fakeLease(2), fault: "auth_rejected" },
      { lease: fakeLease(3), fault: "reputation" },
    ]);
    expect(h.events.at(-1)).toMatchObject({ fault: "auth_rejected", fromExit: "exit-2", toExit: "exit-4" });
  });

  it("fails closed with the gate reason when every attempt is rejected", async () => {
    const h = harness([fakeLease(1), fakeLease(1), fakeLease(1)], { check: gatedCheck });
    const manager = createLeaseManager(h.deps);
    await expect(manager.start()).rejects.toThrow(
      /after 3 attempts: the exit gate rejected the lease: google: 302 to \/sorry\/index/,
    );
    expect(h.events.map((event) => event.fault)).toEqual(["reputation", "reputation", "reputation", "acquire_failed"]);
    expect(manager.state()).toBe("fail");
  });

  it("acquires when the stored lease fails its gate, and records why", async () => {
    const h = harness([fakeLease(2)], { storedLease: fakeLease(1), check: gatedCheck });
    await expect(createLeaseManager(h.deps).start()).resolves.toEqual(fakeLease(2));
    expect(h.events).toEqual([
      {
        at: 1_000_000,
        fault: "acquired",
        fromExit: null,
        toExit: "exit-2",
        message: "the stored lease failed its gate: google: 302 to /sorry/index",
      },
    ]);
  });

  it("records exit_changed before the gate decides on a reused lease", async () => {
    const h = harness([fakeLease(2)], { storedLease: fakeLease(1), storedExitIp: "exit-old", check: gatedCheck });
    await createLeaseManager(h.deps).start();
    expect(h.events.map((event) => [event.fault, event.fromExit, event.toExit])).toEqual([
      ["exit_changed", "exit-old", "exit-1"],
      ["acquired", null, "exit-2"],
    ]);
  });

  it("records exit_changed and reuses a moved lease that passes its gate", async () => {
    const stored = fakeLease(5);
    const h = harness([], { storedLease: stored, storedExitIp: "exit-old", check: gatedCheck });
    await expect(createLeaseManager(h.deps).start()).resolves.toBe(stored);
    expect(h.events.map((event) => [event.fault, event.fromExit, event.toExit])).toEqual([
      ["exit_changed", "exit-old", "exit-5"],
      ["reused", null, "exit-5"],
    ]);
  });

  it("records no exit_changed when the reused exit is the stored one", async () => {
    const h = harness([], { storedLease: fakeLease(5), storedExitIp: "exit-5", check: gatedCheck });
    await createLeaseManager(h.deps).start();
    expect(h.events.map((event) => event.fault)).toEqual(["reused"]);
  });
});

describe("createLeaseManager renewNow with a signal", () => {
  // The check of port 2 waits for release. The other checks pass.
  function slowSecond() {
    let release = (): void => {};
    const check = async (lease: Lease): Promise<LeaseCheckResult> => {
      if (lease.port === 2) await new Promise<void>((resolve) => (release = resolve));
      return portCheck(lease);
    };
    return { check, release: () => release() };
  }
  const reason = new Error("out of time");

  it("ends the renewal at the abort, keeps the lease and its timer, and takes no late result", async () => {
    const slow = slowSecond();
    const first = fakeLease(1, { expiresAt: 1_000_000 + 10 * MINUTE });
    const h = harness([first, fakeLease(2), fakeLease(3)], { check: slow.check });
    const manager = createLeaseManager(h.deps);
    await manager.start();
    const limit = new AbortController();
    const renewal = manager.renewNow(limit.signal);
    await waitFor(() => h.source.renewals.length === 1);
    await new Promise((resolve) => setImmediate(resolve));
    limit.abort(reason);
    await expect(renewal).rejects.toBe(reason);
    slow.release();
    await new Promise((resolve) => setImmediate(resolve));
    expect([manager.current(), manager.state()]).toEqual([first, "ok"]);
    expect(h.events.map((event) => event.fault)).toEqual(["acquired"]);
    expect(h.leases).toHaveLength(1);

    h.clock.advance(9 * MINUTE);
    await waitFor(() => manager.current()?.port === 3);
    expect(h.events.at(-1)).toMatchObject({ fault: "expired", toExit: "exit-3" });
  });

  it("leaves a renewal that a fault started to run on", async () => {
    const slow = slowSecond();
    const h = harness([fakeLease(1), fakeLease(2)], { check: slow.check });
    const manager = createLeaseManager(h.deps);
    await manager.start();
    const faulted = manager.fault("connect_failed");
    await waitFor(() => h.source.renewals.length === 1);
    await new Promise((resolve) => setImmediate(resolve));
    const limit = new AbortController();
    const joined = manager.renewNow(limit.signal);
    limit.abort(reason);
    await expect(joined).rejects.toBe(reason);
    slow.release();
    expect((await faulted)?.port).toBe(2);
    expect(manager.current()?.port).toBe(2);
  });
});

describe("createLeaseManager route", () => {
  it("routes every request to the lease when the source has no route", async () => {
    const manager = createLeaseManager(harness([]).deps);
    await expect(manager.route("https://example.com/", "example.com")).resolves.toBe("PROXY UPSTREAM");
  });

  it("asks the source route when there is one", async () => {
    const h = harness([]);
    h.deps.source = createFakeSource([], { route: (_url, host) => (host === "localhost" ? "DIRECT" : "PROXY UPSTREAM") });
    const manager = createLeaseManager(h.deps);
    await expect(manager.route("http://localhost/", "localhost")).resolves.toBe("DIRECT");
  });
});

async function waitFor(condition: () => boolean): Promise<void> {
  for (let tick = 0; tick < 100; tick += 1) {
    if (condition()) return;
    await new Promise((resolve) => setImmediate(resolve));
  }
  throw new Error("the condition did not hold within 100 ticks");
}
