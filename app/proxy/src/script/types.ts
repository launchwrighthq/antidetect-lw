// Public types of the proxy script engine (spec 2026-11-19-programmable-proxy, 2.7, 2.8).

import type { IpIntel, ProxyType } from "@antidetect/contracts";
import type { GateConfig, GateReport } from "../gate/types.ts";
import type { ProxySource, SecretReader } from "../lease/types.ts";
import type { RandomBytes } from "./random.ts";

export interface ScriptMeta {
  name: string;
  upstreamHosts: string[];
  secrets: string[];
  params: Record<string, unknown>;
  gate: GateConfig | null;
}

export interface ParsedScript {
  meta: ScriptMeta | null;
  hasAcquire: boolean;
  hasRenew: boolean;
  hasRoute: boolean;
  hasAccept: boolean;
  // No acquire: the script only routes and cannot name UPSTREAM.
  plainPac: boolean;
}

export interface ScriptLimits {
  memoryBytes: number;
  // Deadline of one FindProxyForURL call.
  routeMs: number;
  // Deadline of one acquire or renew call, and of the first evaluation of the script.
  lifecycleMs: number;
}

export const DEFAULT_SCRIPT_LIMITS: ScriptLimits = {
  memoryBytes: 32 * 1024 * 1024,
  routeMs: 50,
  lifecycleMs: 2000,
};

export interface ScriptSourceOptions {
  id: string;
  source: string;
  secrets: SecretReader;
  // The profile's script params. They override meta.params.
  params?: Record<string, unknown>;
  limits?: Partial<ScriptLimits>;
  now?: () => number;
  randomBytes?: RandomBytes;
}

export interface ScriptSource extends ProxySource {
  readonly kind: "script";
  readonly upstreamHosts: readonly string[];
  readonly meta: ScriptMeta | null;
  readonly plainPac: boolean;
  route(url: string, host: string): Promise<string>;
  // Runs the script's accept(ctx, report) on a gate report: true accepts, a string is the
  // rejection reason. A script with no accept accepts every report.
  accept(report: GateReport, intel: IpIntel | null): Promise<true | string>;
  logs(): string[];
  dispose(): void;
}

export interface ScriptTestOptions {
  source: string;
  secrets: SecretReader;
  params?: Record<string, unknown>;
  country?: string;
}

export interface ScriptTestLease {
  type: ProxyType;
  host: string;
  port: number;
  country: string | null;
  expiresAt: number | null;
}

export interface ScriptTestResult {
  lease: ScriptTestLease | null;
  route: string | null;
  logs: string[];
  error: string | null;
}
