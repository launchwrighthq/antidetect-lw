// One exit gate run after a passed lease check (spec 2026-11-20-proxy-exit-gate
// 2.2, 2.3). The probes run in this process through the candidate lease; a
// script's accept hook then reads the report in its sandbox.

import type { IpIntel } from "@antidetect/contracts";
import {
  leaseToProxyConfig,
  proxyDispatcher,
  runGate,
  type GateConfig,
  type GateInput,
  type GateReport,
  type GateRunDeps,
  type Lease,
} from "@antidetect/proxy";

export type AcceptHook = (report: GateReport, intel: IpIntel | null) => Promise<true | string>;

export const realGateRunDeps: GateRunDeps = {
  dispatcherFor: (lease) => proxyDispatcher(leaseToProxyConfig(lease)),
};

// The accept hook runs only when every probe passed. Its string is the rejection reason.
export async function runGateCheck(
  gate: GateConfig,
  lease: Lease,
  input: GateInput,
  deps: GateRunDeps,
  accept: AcceptHook | null,
): Promise<GateReport> {
  const report = await runGate(gate, lease, input, deps);
  if (report.rejected !== null || accept === null) return report;
  const verdict = await accept(report, input.intel);
  return verdict === true ? report : { ...report, rejected: verdict };
}
