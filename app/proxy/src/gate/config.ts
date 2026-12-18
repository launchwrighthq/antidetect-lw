// Validation and precedence of a gate config (spec 2026-11-20-proxy-exit-gate 2.5, 2.8).

import {
  GATE_PROBES,
  INTEL_REJECT_FLAGS,
  type GateConfig,
  type GateProbeName,
  type IntelRejectFlag,
  type UnknownPolicy,
} from "./types.ts";

const SHAPE = '{ probes: ["ipv4", "intel", "google", "microsoft"], intel?: { reject: [...] }, onUnknown?: { <probe>: "pass" | "fail" } }';

export class GateConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GateConfigError";
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function namesFrom<T extends string>(raw: unknown, allowed: readonly T[], field: string): T[] {
  if (!Array.isArray(raw)) throw new GateConfigError(`${field} is not an array. Write it as ${SHAPE}.`);
  for (const item of raw) {
    if (typeof item !== "string" || !(allowed as readonly string[]).includes(item)) {
      throw new GateConfigError(`${field} holds "${String(item)}", which is not one of ${allowed.join(", ")}.`);
    }
  }
  return [...new Set(raw as T[])];
}

// where names the field in the error, such as "meta.gate" or "proxy.gate".
export function validateGateConfig(raw: unknown, where: string): GateConfig {
  if (!isPlainObject(raw)) throw new GateConfigError(`${where} is not an object. Write it as ${SHAPE}.`);
  const config: GateConfig = { probes: namesFrom<GateProbeName>(raw.probes, GATE_PROBES, `${where}.probes`) };
  if (raw.intel !== undefined) {
    if (!isPlainObject(raw.intel)) throw new GateConfigError(`${where}.intel is not an object. Write it as ${SHAPE}.`);
    config.intel = { reject: namesFrom<IntelRejectFlag>(raw.intel.reject, INTEL_REJECT_FLAGS, `${where}.intel.reject`) };
  }
  if (raw.onUnknown !== undefined) {
    if (!isPlainObject(raw.onUnknown)) {
      throw new GateConfigError(`${where}.onUnknown is not an object. Write it as ${SHAPE}.`);
    }
    const onUnknown: Partial<Record<GateProbeName, UnknownPolicy>> = {};
    for (const [name, policy] of Object.entries(raw.onUnknown)) {
      if (!(GATE_PROBES as readonly string[]).includes(name)) {
        throw new GateConfigError(`${where}.onUnknown names "${name}", which is not one of ${GATE_PROBES.join(", ")}.`);
      }
      if (policy !== "pass" && policy !== "fail") {
        throw new GateConfigError(`${where}.onUnknown.${name} is "${String(policy)}"; use "pass" or "fail".`);
      }
      onUnknown[name as GateProbeName] = policy;
    }
    config.onUnknown = onUnknown;
  }
  return config;
}

// The gate in effect (2.8): the profile's gate wins, then the script's meta.gate.
// A profile gate with no probes turns the gate off, also over a meta.gate.
export function resolveGate(profileGate: GateConfig | null | undefined, scriptGate: GateConfig | null | undefined): GateConfig | null {
  const gate = profileGate ?? scriptGate ?? null;
  return gate && gate.probes.length > 0 ? gate : null;
}
