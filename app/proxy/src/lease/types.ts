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
  | "reputation";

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
}

export interface LeasePolicy {
  onLaunch: "reuse" | "fresh";
  leadSeconds: number;
  maxAttempts: number;
}

export const DEFAULT_LEASE_POLICY: LeasePolicy = { onLaunch: "reuse", leadSeconds: 60, maxAttempts: 3 };

export interface LeaseEvent {
  at: number;
  // exit_changed: a reused lease came back on another exit IP (exit gate D6).
  fault: LeaseFault | "acquired" | "reused" | "acquire_failed" | "exit_changed";
  fromExit: string | null;
  toExit: string | null;
  message?: string;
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
  clock?: LeaseClock;
  sleep?: (ms: number) => Promise<void>;
}

export interface LeaseManager {
  readonly source: ProxySource;
  // null for a plain PAC source, which holds no lease.
  start(): Promise<Lease | null>;
  current(): Lease | null;
  // Renews with backoff. null means every attempt failed and the relay fails closed.
  fault(fault: LeaseFault, message?: string): Promise<Lease | null>;
  // An abort of signal ends the renewal with its reason, and the lease of before stays in force.
  renewNow(signal?: AbortSignal): Promise<Lease | null>;
  route(url: string, host: string): Promise<string>;
  state(): "ok" | "fail";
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
