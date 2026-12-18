import { describe, expect, it } from "vitest";
import type { Dispatcher } from "undici";
import { runGate, type GateRunDeps } from "../src/gate/gate.ts";
import { GATE_PROBES, GATED_MAX_ATTEMPTS, type GateConfig, type GateInput } from "../src/gate/types.ts";
import { createLeaseManager } from "../src/lease/leaseManager.ts";
import { proxyDispatcher } from "../src/proxyDispatcher.ts";
import { DEFAULT_LEASE_POLICY, leaseToProxyConfig, type Lease, type LeaseEvent } from "../src/lease/types.ts";
import { createFakeClock, createFakeSource, fakeLease, startOpenHttpProxy } from "./support/leaseFakes.ts";
import { fakeGateInput, fakeIntel, fakeRequest, refusedTunnel, type FakeAnswer } from "./support/gateFakes.ts";

const ALL: GateConfig = { probes: [...GATE_PROBES] };
const START = Date.parse("2026-11-20T10:00:00.000Z");

function fakeDeps(answers: Record<string, FakeAnswer> = {}) {
  const fake = fakeRequest(answers);
  const clock = createFakeClock(START);
  const dispatchers: Array<{ lease: Lease; destroyed: boolean }> = [];
  const deps: GateRunDeps = {
    dispatcherFor(lease) {
      const entry = { lease, destroyed: false };
      dispatchers.push(entry);
      return {
        destroy: async () => {
          entry.destroyed = true;
        },
      } as unknown as Dispatcher;
    },
    request: fake.request,
    clock,
    pickWord: () => "coffee",
  };
  return { deps, clock, calls: fake.calls, dispatchers };
}

describe("runGate", () => {
  it("passes a good exit and reports every probe in config order", async () => {
    const { deps, dispatchers, calls } = fakeDeps();
    const lease = fakeLease(1);
    const report = await runGate(ALL, lease, fakeGateInput(), deps);
    expect(report).toEqual({
      at: "2026-11-20T10:00:00.000Z",
      exitIp: "203.0.113.7",
      probes: [
        { name: "ipv4", result: "pass", reason: "IPv4 203.0.113.7" },
        { name: "intel", result: "pass", reason: "no rejected flag, connection residential" },
        { name: "google", result: "pass", reason: "200" },
        { name: "microsoft", result: "pass", reason: "200" },
      ],
      rejected: null,
    });
    expect(calls).toHaveLength(3);
    expect(dispatchers).toEqual([{ lease, destroyed: true }]);
  });

  it("joins the failed probes into the rejection", async () => {
    const { deps } = fakeDeps({
      "https://www.google.com/": { status: 302, headers: { location: "/sorry/index" } },
    });
    const report = await runGate(ALL, fakeLease(1), fakeGateInput({ intel: fakeIntel({ hosting: true }) }), deps);
    expect(report.rejected).toBe("intel: hosting; google: 302 to /sorry/index");
  });

  it("applies the intel reject list of the config", async () => {
    const { deps } = fakeDeps();
    const input = fakeGateInput({ intel: fakeIntel({ hosting: true }) });
    const config: GateConfig = { probes: ["intel"], intel: { reject: ["vpn", "proxy", "tor"] } };
    await expect(runGate(config, fakeLease(1), input, deps)).resolves.toMatchObject({ rejected: null });
  });

  it("resolves an unknown probe by onUnknown, then the default", async () => {
    const failing = { "https://api64.ipify.org": new Error("socket hang up") };
    const byDefault = await runGate({ probes: ["ipv4"] }, fakeLease(1), fakeGateInput(), fakeDeps(failing).deps);
    expect(byDefault.probes[0]!.result).toBe("unknown");
    expect(byDefault.rejected).toBeNull();
    const strict: GateConfig = { probes: ["ipv4"], onUnknown: { ipv4: "fail" } };
    const byConfig = await runGate(strict, fakeLease(1), fakeGateInput(), fakeDeps(failing).deps);
    expect(byConfig.rejected).toBe("ipv4: unknown, api64.ipify.org: socket hang up");
  });

  it("gives a probe that never answers unknown after 10 s on the clock, which fails google", async () => {
    const { deps, clock, calls } = fakeDeps({ "https://www.google.com/": "hang" });
    let settled = false;
    const running = runGate({ probes: ["google"] }, fakeLease(1), fakeGateInput(), deps).finally(() => {
      settled = true;
    });
    await new Promise((resolve) => setImmediate(resolve));
    clock.advance(9_999);
    await new Promise((resolve) => setImmediate(resolve));
    expect(settled).toBe(false);
    clock.advance(1);
    const report = await running;
    expect(report.probes).toEqual([{ name: "google", result: "unknown", reason: "no answer within 10 s" }]);
    expect(report.rejected).toBe("google: unknown, no answer within 10 s");
    expect(calls[0]!.options.signal.aborted).toBe(true);
    expect(clock.pending()).toEqual([]);
  });

  it("opens no connection for a gate of intel only", async () => {
    const { deps, calls, dispatchers } = fakeDeps();
    await runGate({ probes: ["intel"] }, fakeLease(1), fakeGateInput(), deps);
    expect(calls).toEqual([]);
    expect(dispatchers).toEqual([]);
  });

  it("fails microsoft when the proxy refuses CONNECT to login.live.com with 504", async () => {
    const proxy = await startOpenHttpProxy(504);
    try {
      const lease = fakeLease(proxy.port);
      const report = await runGate({ probes: ["microsoft"] }, lease, fakeGateInput(), {
        dispatcherFor: (current) => proxyDispatcher(leaseToProxyConfig(current)),
      });
      expect(report.rejected).toBe("microsoft: the proxy refused the tunnel with 504");
      expect(proxy.events).toMatchObject([{ kind: "CONNECT", target: "login.live.com:443" }]);
    } finally {
      await proxy.stop();
    }
  });
});

describe("runGate as the lease check", () => {
  // Each lease port maps to the gate input its exit reads.
  function gatedHarness(steps: Lease[], inputs: Record<number, Partial<GateInput>>, answers: Record<string, FakeAnswer> = {}) {
    const source = createFakeSource(steps);
    const events: LeaseEvent[] = [];
    const sleeps: number[] = [];
    const { deps } = fakeDeps(answers);
    const manager = createLeaseManager({
      source,
      request: { profileId: "p1", params: {} },
      policy: { ...DEFAULT_LEASE_POLICY, maxAttempts: GATED_MAX_ATTEMPTS },
      clock: createFakeClock(START),
      sleep: async (ms) => {
        sleeps.push(ms);
      },
      onEvent: (event) => {
        events.push(event);
      },
      check: async (lease) => {
        const input = fakeGateInput({ exitIp: `203.0.113.${lease.port}`, ...inputs[lease.port] });
        const gate = await runGate(ALL, lease, input, deps);
        return { exitIp: input.exitIp, country: "US", gate, rejected: gate.rejected };
      },
    });
    return { manager, source, events, sleeps };
  }

  it("renews an IPv6 exit with reputation and names ipv4", async () => {
    const h = gatedHarness([fakeLease(1), fakeLease(2)], { 1: { exitIp: "2001:db8::1" } });
    await expect(h.manager.start()).resolves.toEqual(fakeLease(2));
    expect(h.source.renewals).toEqual([{ lease: fakeLease(1), fault: "reputation" }]);
  });

  it("renews a hosting exit with reputation", async () => {
    const h = gatedHarness([fakeLease(1), fakeLease(2)], { 1: { intel: fakeIntel({ hosting: true }) } });
    await expect(h.manager.start()).resolves.toEqual(fakeLease(2));
    expect(h.source.renewals[0]!.fault).toBe("reputation");
  });

  it("fails closed with acquire_failed after six rejected leases", async () => {
    const steps = [1, 2, 3, 4, 5, 6].map((port) => fakeLease(port));
    const h = gatedHarness(steps, {}, { "https://login.live.com/": refusedTunnel(504) });
    await expect(h.manager.start()).rejects.toThrow(/no working lease after 6 attempts/);
    expect(h.source.renewals.map((renewal) => renewal.fault)).toEqual(Array(5).fill("reputation"));
    expect(h.sleeps).toEqual([1000, 2000, 4000, 8000, 16000]);
    expect(h.events.map((event) => event.fault)).toEqual([...Array(6).fill("reputation"), "acquire_failed"]);
    expect(h.events[6]).toMatchObject({ fault: "acquire_failed", toExit: null });
    expect(h.events[6]!.message).toContain(
      "the exit gate rejected the lease: microsoft: the proxy refused the tunnel with 504",
    );
    expect(h.manager.state()).toBe("fail");
  });
});
