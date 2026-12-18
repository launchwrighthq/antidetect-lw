// Validation of the meta object of a script (spec 2.7).

import { GateConfigError, validateGateConfig } from "../gate/config.ts";
import type { GateConfig } from "../gate/types.ts";
import { ScriptError } from "./errors.ts";
import type { ScriptMeta } from "./types.ts";

const SHAPE = "{ name: string, upstreamHosts: string[], secrets: string[], params: {} }";

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringList(meta: Record<string, unknown>, field: string): string[] {
  const value = meta[field];
  if (!Array.isArray(value) || !value.every((item) => typeof item === "string" && item.length > 0)) {
    throw new ScriptError(`meta.${field} is not an array of non-empty strings. Write meta as ${SHAPE}.`);
  }
  return [...value];
}

// An absent meta.gate keeps the check without the exit gate (spec 2026-11-20-proxy-exit-gate 2.5).
function gateOf(raw: unknown): GateConfig | null {
  if (raw === undefined || raw === null) return null;
  try {
    return validateGateConfig(raw, "meta.gate");
  } catch (error) {
    if (error instanceof GateConfigError) throw new ScriptError(error.message);
    throw error;
  }
}

export function validateMeta(raw: unknown): ScriptMeta {
  if (!isPlainObject(raw)) {
    throw new ScriptError(`meta is not an object. Write meta as ${SHAPE}.`);
  }
  if (typeof raw.name !== "string" || raw.name.length === 0) {
    throw new ScriptError(`meta.name is not a non-empty string. Write meta as ${SHAPE}.`);
  }
  if (!isPlainObject(raw.params)) {
    throw new ScriptError(`meta.params is not an object. Write meta as ${SHAPE}.`);
  }
  return {
    name: raw.name,
    upstreamHosts: stringList(raw, "upstreamHosts"),
    secrets: stringList(raw, "secrets"),
    params: { ...raw.params },
    gate: gateOf(raw.gate),
  };
}
