// One exit gate run (spec 2026-11-20-proxy-exit-gate 2.2 to 2.4): the probes of the
// config run in parallel through the lease, each under PROBE_DEADLINE_MS.

import type { Dispatcher } from "undici";
import type { Lease, LeaseClock } from "../lease/types.ts";
import { PROBES, requestThroughLease, type ProbeRequest, type ProbeVerdict } from "./probes.ts";
import {
  DEFAULT_INTEL_REJECT,
  DEFAULT_ON_UNKNOWN,
  PROBE_DEADLINE_MS,
  type GateConfig,
  type GateInput,
  type GateProbeName,
  type GateReport,
  type ProbeOutcome,
} from "./types.ts";
import { pickProbeWord } from "./words.ts";

export interface GateRunDeps {
  // The core passes proxyDispatcher(leaseToProxyConfig(lease)). The gate destroys it after the run.
  dispatcherFor(lease: Lease): Dispatcher;
  request?: ProbeRequest;
  clock?: LeaseClock;
  pickWord?: () => string;
}

const realClock: LeaseClock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

// The first of the probe and its deadline wins. The deadline aborts the requests.
function underDeadline(run: (signal: AbortSignal) => Promise<ProbeVerdict>, clock: LeaseClock): Promise<ProbeVerdict> {
  const controller = new AbortController();
  return new Promise((resolve, reject) => {
    const timer = clock.setTimeout(() => {
      controller.abort(new Error(`the probe ran past its ${PROBE_DEADLINE_MS} ms deadline`));
      resolve({ result: "unknown", reason: `no answer within ${PROBE_DEADLINE_MS / 1000} s` });
    }, PROBE_DEADLINE_MS);
    run(controller.signal).then(
      (verdict) => {
        clock.clearTimeout(timer);
        resolve(verdict);
      },
      (error: unknown) => {
        clock.clearTimeout(timer);
        reject(error);
      },
    );
  });
}

function failed(config: GateConfig, outcome: ProbeOutcome): boolean {
  if (outcome.result === "unknown") return (config.onUnknown?.[outcome.name] ?? DEFAULT_ON_UNKNOWN[outcome.name]) === "fail";
  return outcome.result === "fail";
}

function rejection(config: GateConfig, outcomes: ProbeOutcome[]): string | null {
  const reasons = outcomes
    .filter((outcome) => failed(config, outcome))
    .map((outcome) => `${outcome.name}: ${outcome.result === "unknown" ? `unknown, ${outcome.reason}` : outcome.reason}`);
  return reasons.length > 0 ? reasons.join("; ") : null;
}

export async function runGate(config: GateConfig, lease: Lease, input: GateInput, deps: GateRunDeps): Promise<GateReport> {
  const clock = deps.clock ?? realClock;
  const send = deps.request ?? requestThroughLease;
  const word = (deps.pickWord ?? pickProbeWord)();
  const intelReject = config.intel?.reject ?? DEFAULT_INTEL_REJECT;
  // Created on the first request, so a gate of intel only opens no connection.
  let dispatcher: Dispatcher | null = null;

  const runProbe = async (name: GateProbeName): Promise<ProbeOutcome> => {
    const verdict = await underDeadline(
      (signal) =>
        PROBES[name]({
          input,
          intelReject,
          word,
          get: (url, headers, maxBodyBytes) => {
            dispatcher ??= deps.dispatcherFor(lease);
            return send(url, { dispatcher, headers, signal, maxBodyBytes });
          },
        }),
      clock,
    );
    return { name, ...verdict };
  };

  try {
    const probes = await Promise.all(config.probes.map(runProbe));
    return { at: new Date(clock.now()).toISOString(), exitIp: input.exitIp, probes, rejected: rejection(config, probes) };
  } finally {
    if (dispatcher !== null) await (dispatcher as Dispatcher).destroy();
  }
}
