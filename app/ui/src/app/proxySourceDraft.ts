// The editor draft of a proxy source (programmable proxy spec D1, 2.9). Manual
// keeps today's static ProxyInput in the editor draft. Provider and Script keep
// their fields here as typed text, and the save builds the ProfileProxyInput.

import type {
  GateConfig,
  LeaseOnFault,
  LeasePolicy,
  LeaseProvider,
  ProfileProxyInput,
  ProxyInput,
  ProxyRecord,
  ProxySource,
  StoredPolicy,
} from "../api/types.ts";
import { DEFAULT_ACCOUNT } from "./proxyAccounts.ts";
import { proxyForSave } from "./proxyDraft.ts";

export interface ProxySourceDraft {
  source: ProxySource;
  provider: LeaseProvider;
  // The slug of the provider account (proxy screen spec D3). "default" saves no account.
  account: string;
  country: string;
  lifetimeMinutes: string;
  scriptId: string;
  paramsText: string;
  onLaunch: LeasePolicy["onLaunch"];
  // Empty inherits the account or the core setting, and the save leaves the field out.
  recovery: "" | "on" | "off";
  recoverySeconds: string;
  recoveryMaxSeconds: string;
  onFault: "" | LeaseOnFault;
  launchRecovery: "" | "on" | "off";
  // The profile's own gate (proxy exit gate spec 2.8). null leaves a script on its
  // meta.gate, and leaves a provider with no gate.
  gate: GateConfig | null;
}

export const DEFAULT_LIFETIME_MINUTES = 120;

export function emptySourceDraft(): ProxySourceDraft {
  return {
    source: "static",
    provider: "iproyal",
    account: DEFAULT_ACCOUNT,
    country: "",
    lifetimeMinutes: String(DEFAULT_LIFETIME_MINUTES),
    scriptId: "",
    paramsText: "",
    onLaunch: "reuse",
    recovery: "",
    recoverySeconds: "",
    recoveryMaxSeconds: "",
    onFault: "",
    launchRecovery: "",
    gate: null,
  };
}

export const RECOVERY_SECONDS_MAX = 3600;
const RECOVERY_SECONDS_MIN = 5;

export function sourceDraftFromRecord(record: ProxyRecord | null): ProxySourceDraft {
  const draft = emptySourceDraft();
  const config = record?.sourceConfig ?? null;
  if (record === null || record.source === "static" || config === null) return draft;
  return {
    source: record.source,
    provider: config.provider ?? draft.provider,
    account: config.account ?? DEFAULT_ACCOUNT,
    country: config.country ?? "",
    lifetimeMinutes: String(config.lifetimeMinutes ?? DEFAULT_LIFETIME_MINUTES),
    scriptId: config.scriptId ?? "",
    paramsText: config.params && Object.keys(config.params).length > 0 ? JSON.stringify(config.params) : "",
    onLaunch: config.policy.onLaunch,
    recovery: config.policy.recovery === undefined ? "" : config.policy.recovery ? "on" : "off",
    recoverySeconds: config.policy.recoverySeconds === undefined ? "" : String(config.policy.recoverySeconds),
    recoveryMaxSeconds: config.policy.recoveryMaxSeconds === undefined ? "" : String(config.policy.recoveryMaxSeconds),
    onFault: config.policy.onFault ?? "",
    launchRecovery: config.policy.launchRecovery === undefined ? "" : config.policy.launchRecovery ? "on" : "off",
    gate: config.gate ?? null,
  };
}

export function countryError(country: string, required: boolean): string | null {
  const value = country.trim();
  if (value.length === 0) return required ? "Enter a two-letter country code, such as US." : null;
  return /^[A-Za-z]{2}$/.test(value) ? null : "Use a two-letter country code, such as US.";
}

export function lifetimeError(text: string): string | null {
  const minutes = Number(text);
  return Number.isInteger(minutes) && minutes >= 1 && minutes <= 10080
    ? null
    : "Use whole minutes from 1 to 10080.";
}

export function paramsError(text: string): string | null {
  if (text.trim().length === 0) return null;
  try {
    const value: unknown = JSON.parse(text);
    return isPlainObject(value) ? null : 'Use a JSON object, such as { "lifetimeMinutes": 60 }.';
  } catch {
    return 'The parameters are not valid JSON. Use an object, such as { "lifetimeMinutes": 60 }.';
  }
}

// An empty value inherits. The core also checks the longest retry against an inherited first retry.
export function recoverySecondsError(text: string, floor: number = RECOVERY_SECONDS_MIN): string | null {
  if (text.trim().length === 0) return null;
  const seconds = Number(text);
  return Number.isInteger(seconds) && seconds >= floor && seconds <= RECOVERY_SECONDS_MAX
    ? null
    : `Use whole seconds from ${floor} to ${RECOVERY_SECONDS_MAX}, or leave it empty.`;
}

export function recoveryMaxFloor(draft: ProxySourceDraft): number {
  return recoverySecondsError(draft.recoverySeconds) === null && draft.recoverySeconds.trim().length > 0
    ? Number(draft.recoverySeconds)
    : RECOVERY_SECONDS_MIN;
}

function policyProblem(draft: ProxySourceDraft): string | null {
  const first = recoverySecondsError(draft.recoverySeconds);
  if (first) return `First retry: ${first}`;
  const longest = recoverySecondsError(draft.recoveryMaxSeconds, recoveryMaxFloor(draft));
  return longest ? `Longest retry: ${longest}` : null;
}

// The first reason the source cannot be saved, or null when it can.
export function sourceProblem(draft: ProxySourceDraft): string | null {
  if (draft.source !== "static") {
    const policy = policyProblem(draft);
    if (policy) return policy;
  }
  if (draft.source === "provider") {
    const country = countryError(draft.country, true);
    if (country) return `Proxy country: ${country}`;
    if (draft.provider === "iproyal") {
      const lifetime = lifetimeError(draft.lifetimeMinutes);
      if (lifetime) return `Proxy lifetime: ${lifetime}`;
    }
    return null;
  }
  if (draft.source === "script") {
    if (draft.scriptId.length === 0) return "Proxy script: pick a script.";
    const country = countryError(draft.country, false);
    if (country) return `Proxy country: ${country}`;
    const params = paramsError(draft.paramsText);
    return params ? `Proxy parameters: ${params}` : null;
  }
  return null;
}

// The proxy body of the save. A static source sends the manual proxy unchanged.
export function sourceForSave(draft: ProxySourceDraft, manual: ProxyInput | null): ProfileProxyInput | null {
  const policy = policyForSave(draft);
  if (draft.source === "provider") {
    return {
      source: "provider",
      provider: draft.provider,
      ...(draft.account !== DEFAULT_ACCOUNT ? { account: draft.account } : {}),
      country: draft.country.trim().toUpperCase(),
      ...(draft.provider === "iproyal" ? { lifetimeMinutes: Number(draft.lifetimeMinutes) } : {}),
      policy,
      gate: draft.gate,
    };
  }
  if (draft.source === "script") {
    const country = draft.country.trim().toUpperCase();
    const params = draft.paramsText.trim().length > 0 ? (JSON.parse(draft.paramsText) as Record<string, unknown>) : undefined;
    return {
      source: "script",
      scriptId: draft.scriptId,
      ...(country.length > 0 ? { country } : {}),
      ...(params ? { params } : {}),
      policy,
      gate: draft.gate,
    };
  }
  return proxyForSave(manual);
}

// Only the fields the profile sets, so an absent one reads the account or the core setting.
function policyForSave(draft: ProxySourceDraft): Partial<StoredPolicy> {
  return {
    onLaunch: draft.onLaunch,
    ...(draft.recovery !== "" ? { recovery: draft.recovery === "on" } : {}),
    ...(draft.recoverySeconds.trim() !== "" ? { recoverySeconds: Number(draft.recoverySeconds) } : {}),
    ...(draft.recoveryMaxSeconds.trim() !== "" ? { recoveryMaxSeconds: Number(draft.recoveryMaxSeconds) } : {}),
    ...(draft.onFault !== "" ? { onFault: draft.onFault } : {}),
    ...(draft.launchRecovery !== "" ? { launchRecovery: draft.launchRecovery === "on" } : {}),
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
