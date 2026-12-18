// The exit gate contract (spec 2026-11-20-proxy-exit-gate, 2.2 to 2.5). The app
// runs the probes through a candidate lease; a script only reads the report.

import type { IpIntel } from "@antidetect/contracts";

export const GATE_PROBES = ["ipv4", "intel", "google", "microsoft"] as const;
export type GateProbeName = (typeof GATE_PROBES)[number];

// The intel flags a gate can reject. "datacenter" matches connection "datacenter".
export const INTEL_REJECT_FLAGS = ["vpn", "proxy", "tor", "hosting", "datacenter"] as const;
export type IntelRejectFlag = (typeof INTEL_REJECT_FLAGS)[number];

export type ProbeResult = "pass" | "fail" | "unknown";
export type UnknownPolicy = "pass" | "fail";

// The shape of meta.gate in a script and of gate in a profile proxy setting.
export interface GateConfig {
  probes: GateProbeName[];
  intel?: { reject: IntelRejectFlag[] };
  onUnknown?: Partial<Record<GateProbeName, UnknownPolicy>>;
}

export const DEFAULT_INTEL_REJECT: readonly IntelRejectFlag[] = INTEL_REJECT_FLAGS;
export const DEFAULT_ON_UNKNOWN: Readonly<Record<GateProbeName, UnknownPolicy>> = {
  ipv4: "pass",
  intel: "pass",
  google: "fail",
  microsoft: "fail",
};
export const PROBE_DEADLINE_MS = 10_000;
// maxAttempts of a gated lease when the profile policy sets none (D7).
export const GATED_MAX_ATTEMPTS = 6;

export interface ProbeOutcome {
  name: GateProbeName;
  result: ProbeResult;
  reason: string;
}

export interface GateReport {
  at: string;
  exitIp: string | null;
  probes: ProbeOutcome[];
  // null means the lease passed. Otherwise the reason the lease manager logs.
  rejected: string | null;
}

// What one gate run needs from the check that came before it.
export interface GateInput {
  exitIp: string | null;
  intel: IpIntel | null;
  // Headers the google probe sends, from the profile's device config.
  userAgent: string;
  acceptLanguage: string;
}
