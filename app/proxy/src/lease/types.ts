// The lease contract of the programmable proxy (spec 2026-11-19-programmable-proxy,
// D1, D3). A source acquires and renews leases. The lease manager applies the
// renewal policy. The relay asks the manager for the current upstream.

import type { ProxyConfig, ProxyType } from "@antidetect/contracts";
import type { GateReport } from "../gate/types.ts";

export type LeaseFault =
  | "expired"
  | "auth_rejected"
  | "unavailable"
  | "connect_failed"
  | "timeout"
  | "country_mismatch"
  | "manual"
  // The lease failed the exit gate (spec 2026-11-20-proxy-exit-gate D2).
  | "reputation"
  // The host's own network failed, such as EAI_AGAIN for the lease host. The address is not at fault.
  | "network";

export interface LeaseRequest {
  profileId: string;
  // ISO 3166-1 alpha-2, upper case.
  country?: string;
  params: Record<string, unknown>;
}

export interface Lease {
  // HTTP, HTTPS or SOCKS5 only.
  type: ProxyType;
  host: string;
  port: number;
  username?: string;
  password?: string;
  country?: string;
  // Epoch milliseconds. An absent expiresAt never expires.
  acquiredAt: number;
  expiresAt?: number;
}

export interface SecretReader {
  get(name: string): Promise<string | null>;
}

export interface ProxySource {
  readonly kind: "provider" | "script";
  readonly name: string;
  // The hosts a script may name. Absent for a built-in source.
  readonly upstreamHosts?: readonly string[];
  // A script with no acquire: it only routes, holds no lease and no secret.
  readonly plainPac?: boolean;
  acquire(request: LeaseRequest): Promise<Lease>;
  // null gives up: the manager then fails closed.
  renew(lease: Lease, fault: LeaseFault, request: LeaseRequest): Promise<Lease | null>;
  // A PAC result string such as "PROXY UPSTREAM" or "DIRECT".
  route?(url: string, host: string): Promise<string>;
  // Whether the provider still lists the address of lease. Absent, every address is valid.
  stillValid?(lease: Lease, request: LeaseRequest): Promise<boolean>;
}

export interface LeaseRecoveryPolicy {
  enabled: boolean;
  // The first gap between two recovery rounds. Each failed round doubles it up to maxSeconds.
  firstSeconds: number;
  maxSeconds: number;
  // A start whose pinned stored lease, or whose stored lease on a network fault, fails only on
  // faults that say nothing about the address recovers on that lease instead of failing.
  // Absent means off. It acts only with enabled.
  atLaunch?: boolean;
}

export interface LeasePolicy {
  onLaunch: "reuse" | "fresh";
  leadSeconds: number;
  maxAttempts: number;
  // "same" checks the current address again on a fault that says nothing about the address.
  // Absent means "next".
  onFault?: "same" | "next";
  // Absent means off: a failed renewal fails closed for good.
  recovery?: LeaseRecoveryPolicy;
}

export const DEFAULT_LEASE_POLICY: LeasePolicy = { onLaunch: "reuse", leadSeconds: 60, maxAttempts: 3 };

export interface LeaseEvent {
  at: number;
  // exit_changed: the lease moved to another exit IP on a reuse or for unique
  // assignment. recovered: a recovery round installed a lease again.
  fault: LeaseFault | "acquired" | "reused" | "acquire_failed" | "exit_changed" | "recovered";
  fromExit: string | null;
  toExit: string | null;
  message?: string;
  // Set on exit_changed only.
  reason?: "reused" | "unique";
  // Set on acquire_failed when the stored lease stays the base of the next launch.
  storedKept?: true;
  // Set on the start event of a launch that opened while its lease recovers.
  recovering?: true;
}

// The recovery of a lease whose renewal failed while its profile runs, or whose start failed
// with recovery at launch on. The relay refuses every request meanwhile.
export interface LeaseRecoveryState {
  // Epoch milliseconds.
  since: number;
  nextAttemptAt: number;
  // The lease that each round starts from. Its address stays held.
  base: Lease;
  // The fault that started the recovery. Each round renews with it.
  fault: LeaseFault;
}

export interface LeaseCheckResult {
  exitIp: string | null;
  country: string | null;
  timezoneMismatch?: boolean;
  // Set by a gated check: the gate report, and its rejection reason when it failed.
  gate?: GateReport;
  rejected?: string | null;
}

export interface LeaseClock {
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface LeaseManagerDeps {
  source: ProxySource;
  request: LeaseRequest;
  policy: LeasePolicy;
  storedLease?: Lease | null;
  // The exit IP recorded with the stored lease. A reuse that reads another IP
  // records exit_changed (exit gate D6).
  storedExitIp?: string | null;
  // signal aborts with the renewNow that asked for the check.
  check?: (lease: Lease, signal?: AbortSignal) => Promise<LeaseCheckResult>;
  onLease?: (lease: Lease, exitIp: string | null) => void | Promise<void>;
  onEvent?: (event: LeaseEvent) => void | Promise<void>;
  // Called when recovery starts and after each failed round with the new state, and with
  // null when a round succeeds. A stopped manager calls it no more.
  onRecovery?: (state: LeaseRecoveryState | null) => void | Promise<void>;
  clock?: LeaseClock;
  sleep?: (ms: number) => Promise<void>;
}

export interface LeaseManager {
  readonly source: ProxySource;
  // null for a plain PAC source, which holds no lease, and for a start that entered recovery.
  start(): Promise<Lease | null>;
  current(): Lease | null;
  // Renews with backoff. null means every attempt failed and the relay fails closed.
  fault(fault: LeaseFault, message?: string): Promise<Lease | null>;
  // An abort of signal ends the renewal with its reason, and the lease of before stays in force.
  renewNow(signal?: AbortSignal): Promise<Lease | null>;
  route(url: string, host: string): Promise<string>;
  state(): "ok" | "fail" | "recovering";
  // null unless the state is recovering.
  recovery(): LeaseRecoveryState | null;
  // A relay request while recovering: starts a round early, at most once per gap.
  wake(): void;
  // For good. A start or a renewal in flight makes no new attempt and calls neither onLease
  // nor onEvent, so it cannot write over the lease of a later manager.
  stop(): void;
}

export function leaseToProxyConfig(lease: Lease): ProxyConfig {
  const config: ProxyConfig = { type: lease.type, host: lease.host, port: lease.port };
  if (lease.username) config.username = lease.username;
  if (lease.password) config.password = lease.password;
  return config;
}
