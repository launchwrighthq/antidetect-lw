// The settings of a provider or script proxy (spec 2026-11-19-programmable-proxy
// D1, 2.9). A PATCH or POST body gives them as a ProxyInput. The proxies row keeps
// them as JSON in source_json, and the profile detail shows them as sourceConfig.

import {
  ACCOUNT_SLUG_PATTERN,
  DEFAULT_ACCOUNT_SLUG,
  DEFAULT_LEASE_POLICY,
  GateConfigError,
  validateGateConfig,
  type GateConfig,
  type LeasePolicy,
} from "@antidetect/proxy";
import { badRequest } from "./errors.ts";

export type ProxySourceKind = "static" | "provider" | "script";
export type LeaseProvider = "iproyal" | "webshare";

export interface PolicyInput {
  onLaunch?: "reuse" | "fresh";
  leadSeconds?: number;
  maxAttempts?: number;
  onFault?: "same" | "next";
  recovery?: boolean;
  recoverySeconds?: number;
  recoveryMaxSeconds?: number;
  launchRecovery?: boolean;
}

// An absent new field reads the account or the core setting at launch, so readPolicy
// stores one only when the input sets it.
export type StoredPolicy = Pick<LeasePolicy, "onLaunch" | "leadSeconds" | "maxAttempts"> & {
  onFault?: "same" | "next";
  recovery?: boolean;
  recoverySeconds?: number;
  recoveryMaxSeconds?: number;
  launchRecovery?: boolean;
};

// The recovery gaps in seconds, of the core settings and of a profile policy.
export const LEASE_RECOVERY_SECONDS = { min: 5, max: 3600, default: 30, maxDefault: 300 } as const;

export interface ProviderProxyInput {
  source: "provider";
  provider: LeaseProvider;
  // The slug of a provider account (proxy screen accounts D3). Absent means "default".
  account?: string;
  country: string;
  lifetimeMinutes?: number;
  policy?: PolicyInput;
  gate?: GateConfig | null;
}

export interface ScriptProxyInput {
  source: "script";
  scriptId: string;
  country?: string;
  params?: Record<string, unknown>;
  policy?: PolicyInput;
  gate?: GateConfig | null;
}

export type SourceProxyInput = ProviderProxyInput | ScriptProxyInput;

export interface SourceConfig {
  provider?: LeaseProvider;
  // The slug of an added provider account. Absent means the Default account.
  account?: string;
  scriptId?: string;
  country?: string;
  lifetimeMinutes?: number;
  params?: Record<string, unknown>;
  policy: StoredPolicy;
  // The exit gate of the profile (exit gate D8). Absent means none: a script source then uses meta.gate.
  gate?: GateConfig;
}

// The highest maxAttempts a profile may set. Each attempt waits twice as long.
const MAX_ATTEMPTS_CAP = 10;

export function isSourceInput(input: { source?: unknown }): input is SourceProxyInput {
  return input.source === "provider" || input.source === "script";
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readCountry(value: unknown, required: boolean): string | undefined {
  if (value === undefined && !required) return undefined;
  if (typeof value !== "string" || !/^[A-Za-z]{2}$/.test(value)) {
    throw badRequest(`proxy.country is ${JSON.stringify(value)}; set a 2-letter ISO code such as US`);
  }
  return value.toUpperCase();
}

function defaultPolicy(): StoredPolicy {
  const { onLaunch, leadSeconds, maxAttempts } = DEFAULT_LEASE_POLICY;
  return { onLaunch, leadSeconds, maxAttempts };
}

function isWholeSeconds(value: unknown, min: number): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= LEASE_RECOVERY_SECONDS.max;
}

function readRecoveryFields(value: Record<string, unknown>, policy: StoredPolicy): void {
  const { min, max } = LEASE_RECOVERY_SECONDS;
  if (value.onFault !== undefined) {
    if (value.onFault !== "same" && value.onFault !== "next") {
      throw badRequest(`proxy.policy.onFault is ${JSON.stringify(value.onFault)}; use "same" or "next"`);
    }
    policy.onFault = value.onFault;
  }
  if (value.recovery !== undefined) {
    if (typeof value.recovery !== "boolean") throw badRequest(`proxy.policy.recovery is ${JSON.stringify(value.recovery)}; use true or false`);
    policy.recovery = value.recovery;
  }
  if (value.launchRecovery !== undefined) {
    if (typeof value.launchRecovery !== "boolean") {
      throw badRequest(`proxy.policy.launchRecovery is ${JSON.stringify(value.launchRecovery)}; use true or false`);
    }
    policy.launchRecovery = value.launchRecovery;
  }
  if (value.recoverySeconds !== undefined) {
    if (!isWholeSeconds(value.recoverySeconds, min)) {
      throw badRequest(`proxy.policy.recoverySeconds is ${JSON.stringify(value.recoverySeconds)}; use a whole number of seconds from ${min} to ${max}`);
    }
    policy.recoverySeconds = value.recoverySeconds;
  }
  if (value.recoveryMaxSeconds !== undefined) {
    const first = policy.recoverySeconds ?? LEASE_RECOVERY_SECONDS.default;
    if (!isWholeSeconds(value.recoveryMaxSeconds, first)) {
      throw badRequest(
        `proxy.policy.recoveryMaxSeconds is ${JSON.stringify(value.recoveryMaxSeconds)}; use a whole number of seconds from ${first} to ${max}`,
      );
    }
    policy.recoveryMaxSeconds = value.recoveryMaxSeconds;
  }
}

export function readPolicy(value: unknown): StoredPolicy {
  if (value === undefined) return defaultPolicy();
  if (!isPlainObject(value)) throw badRequest("proxy.policy is not an object; send { onLaunch, leadSeconds, maxAttempts }");
  const policy = defaultPolicy();
  if (value.onLaunch !== undefined) {
    if (value.onLaunch !== "reuse" && value.onLaunch !== "fresh") {
      throw badRequest(`proxy.policy.onLaunch is ${JSON.stringify(value.onLaunch)}; use "reuse" or "fresh"`);
    }
    policy.onLaunch = value.onLaunch;
  }
  if (value.leadSeconds !== undefined) {
    if (typeof value.leadSeconds !== "number" || !Number.isFinite(value.leadSeconds) || value.leadSeconds < 0) {
      throw badRequest(`proxy.policy.leadSeconds is ${JSON.stringify(value.leadSeconds)}; use 0 or more seconds`);
    }
    policy.leadSeconds = value.leadSeconds;
  }
  if (value.maxAttempts !== undefined) {
    const attempts = value.maxAttempts;
    if (typeof attempts !== "number" || !Number.isInteger(attempts) || attempts < 1 || attempts > MAX_ATTEMPTS_CAP) {
      throw badRequest(`proxy.policy.maxAttempts is ${JSON.stringify(attempts)}; use a whole number from 1 to ${MAX_ATTEMPTS_CAP}`);
    }
    policy.maxAttempts = attempts;
  }
  readRecoveryFields(value, policy);
  return policy;
}

// A gate from a request body. where names the field in the 400 message.
export function readGateInput(value: unknown, where: string): GateConfig | null {
  if (value === undefined || value === null) return null;
  try {
    return validateGateConfig(value, where);
  } catch (error) {
    if (error instanceof GateConfigError) throw badRequest(error.message);
    throw error;
  }
}

// A static proxy cannot rotate, so a gate on it is refused (exit gate 2.8).
export function refuseStaticGate(input: object): void {
  const gate: unknown = "gate" in input ? input.gate : undefined;
  if (gate !== undefined && gate !== null) {
    throw badRequest("proxy.gate applies to a provider or script source; a static proxy cannot rotate, so remove gate");
  }
}

function withGate(config: SourceConfig, input: Record<string, unknown>): SourceConfig {
  const gate = readGateInput(input.gate, "proxy.gate");
  return gate ? { ...config, gate } : config;
}

function readProvider(input: Record<string, unknown>): SourceConfig {
  if (input.provider !== "iproyal" && input.provider !== "webshare") {
    throw badRequest(`proxy.provider is ${JSON.stringify(input.provider)}; use "iproyal" or "webshare"`);
  }
  const config: SourceConfig = { provider: input.provider, country: readCountry(input.country, true), policy: readPolicy(input.policy) };
  const account = readAccount(input.account);
  if (account !== undefined) config.account = account;
  if (input.lifetimeMinutes !== undefined) {
    const minutes = input.lifetimeMinutes;
    if (typeof minutes !== "number" || !Number.isInteger(minutes) || minutes < 1) {
      throw badRequest(`proxy.lifetimeMinutes is ${JSON.stringify(minutes)}; use a whole number of minutes of 1 or more`);
    }
    config.lifetimeMinutes = minutes;
  }
  return config;
}

// "default" and an absent account both mean the Default account, which is stored absent.
function readAccount(value: unknown): string | undefined {
  if (value === undefined || value === null || value === DEFAULT_ACCOUNT_SLUG) return undefined;
  if (typeof value !== "string" || !ACCOUNT_SLUG_PATTERN.test(value)) {
    throw badRequest(`proxy.account is ${JSON.stringify(value)}; send the slug of a provider account, such as team-b`);
  }
  return value;
}

function readScript(input: Record<string, unknown>): SourceConfig {
  if (typeof input.scriptId !== "string" || input.scriptId.length === 0) {
    throw badRequest("proxy.scriptId is missing; send the id of a saved proxy script");
  }
  const config: SourceConfig = { scriptId: input.scriptId, policy: readPolicy(input.policy) };
  const country = readCountry(input.country, false);
  if (country !== undefined) config.country = country;
  if (input.params !== undefined) {
    if (!isPlainObject(input.params)) throw badRequest("proxy.params is not an object; send a JSON object");
    config.params = { ...input.params };
  }
  return config;
}

// Validate a provider or script input and return the stored settings.
export function sourceConfigFromInput(input: SourceProxyInput): SourceConfig {
  const raw = input as unknown as Record<string, unknown>;
  return withGate(input.source === "provider" ? readProvider(raw) : readScript(raw), raw);
}

export function parseSourceJson(json: string | null): SourceConfig | null {
  if (json === null) return null;
  return JSON.parse(json) as SourceConfig;
}
