// Edits of a gate config in the profile editor (proxy exit gate spec 2.4, 2.8).
// Each edit gives a new config and keeps the probe and flag order of the spec.

import { gateProbes, intelRejectFlags, type GateConfig, type GateProbeName, type IntelRejectFlag } from "../api/types.ts";

// What the switch turns on: every probe, and every intel flag rejects.
export function defaultGate(): GateConfig {
  return { probes: [...gateProbes], intel: { reject: [...intelRejectFlags] } };
}

// A gate with no intel list rejects every flag, as the core does.
export function rejectedFlags(config: GateConfig): readonly IntelRejectFlag[] {
  return config.intel?.reject ?? intelRejectFlags;
}

export function withProbe(config: GateConfig, name: GateProbeName, on: boolean): GateConfig {
  const probes = gateProbes.filter((probe) => (probe === name ? on : config.probes.includes(probe)));
  return { ...config, probes };
}

export function withRejectFlag(config: GateConfig, flag: IntelRejectFlag, on: boolean): GateConfig {
  const current = rejectedFlags(config);
  const reject = intelRejectFlags.filter((item) => (item === flag ? on : current.includes(item)));
  return { ...config, intel: { reject } };
}
