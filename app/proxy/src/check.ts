// The proxy check (spec section 2.5, rule 4; R31). It connects through the proxy,
// reads the exit IP, runs IP-to-geo, compares the exit timezone with the
// profile's claimed timezone, times the round trip to the exit, and resolves a
// hostname through the proxy to prove DNS does not fall back to the local
// resolver. It also reports that the launch enforces WebRTC exit-only. A connect
// failure is reported as unreachable with its reason, never thrown, so a launch
// can warn and continue.

import type { IpIntel, ProxyConfig } from "@antidetect/contracts";
import type { Dispatcher } from "undici";
import { createJsonHttpClient, type JsonHttpClient } from "./httpClient.ts";
import { createExitIpReader, type ExitIpReader } from "./exitIp.ts";
import { createIpGeoLookup, type IpGeo, type IpGeoLookup } from "./ipGeo.ts";
import { createDnsProbe, type DnsProbe } from "./dnsProbe.ts";
import { webrtcExitOnlyEnforced } from "./launchArgs.ts";
import { proxyDispatcher } from "./proxyDispatcher.ts";
import { createRelayedProxyChecker } from "./relayedChecker.ts";

export interface ProxyCheckResult {
  reachable: boolean;
  exitIp?: string;
  country?: string;
  timezone?: string;
  timezoneMismatch: boolean;
  // The round-trip time to the exit in milliseconds, absent when unreachable (R23).
  latencyMs?: number;
  // DNS resolved at the proxy, not the local resolver (R31). False until proven.
  dnsThroughProxy: boolean;
  // The launch enforces WebRTC exit-only via WEBRTC_FLAG (R31, R51), a policy not a probe.
  webrtcExitOnly: boolean;
  error?: string;
  // The socket code of the failure, such as EAI_AGAIN, when the error carries one.
  errorCode?: string;
  // The HTTP status of the upstream proxy's CONNECT reply, such as 407, when it refused.
  errorStatus?: number;
  // The IP intel of the exit (spec D42), added by the core. Null when the check
  // read no exit IP or a peer replica holds the lookup.
  intel?: IpIntel | null;
}

export interface ProxyChecker {
  // An abort of signal closes the connections of the check, which then reads unreachable.
  check(proxy: ProxyConfig, profileTimezone?: string, signal?: AbortSignal): Promise<ProxyCheckResult>;
}

export interface ProxyCheckDeps {
  exitIp: ExitIpReader;
  geo: IpGeoLookup;
  dispatcherFor: (proxy: ProxyConfig) => Dispatcher | undefined;
  // Resolve a hostname through the proxy. Absent, dnsThroughProxy stays false,
  // so the check never claims a DNS result it did not compute (R31).
  dns?: DnsProbe;
}

export function createProxyChecker(deps: ProxyCheckDeps): ProxyChecker {
  const webrtcExitOnly = webrtcExitOnlyEnforced();
  return {
    async check(proxy, profileTimezone, signal) {
      let dispatcher: Dispatcher | undefined;
      try {
        dispatcher = deps.dispatcherFor(proxy);
      } catch (error) {
        return { reachable: false, timezoneMismatch: false, dnsThroughProxy: false, webrtcExitOnly, ...failureOf(error) };
      }

      const end = (): void => void dispatcher?.destroy();
      if (signal?.aborted) end();
      signal?.addEventListener("abort", end, { once: true });
      try {
        return await readExit(deps, dispatcher, webrtcExitOnly, profileTimezone);
      } finally {
        signal?.removeEventListener("abort", end);
      }
    },
  };
}

async function readExit(
  deps: ProxyCheckDeps,
  dispatcher: Dispatcher | undefined,
  webrtcExitOnly: boolean,
  profileTimezone: string | undefined,
): Promise<ProxyCheckResult> {
  let exitIp: string;
  const startedAt = Date.now();
  try {
    exitIp = await deps.exitIp.read(dispatcher);
  } catch (error) {
    return { reachable: false, timezoneMismatch: false, dnsThroughProxy: false, webrtcExitOnly, ...failureOf(error) };
  }
  const latencyMs = Date.now() - startedAt;

  const dnsThroughProxy = await resolveDns(deps.dns, dispatcher);

  let geo: IpGeo;
  try {
    geo = await deps.geo.lookup(exitIp, dispatcher);
  } catch (error) {
    return { reachable: true, exitIp, latencyMs, dnsThroughProxy, webrtcExitOnly, timezoneMismatch: false, error: messageOf(error) };
  }

  const compared = profileTimezone !== undefined && profileTimezone.length > 0;
  return {
    reachable: true,
    exitIp,
    country: geo.country,
    timezone: geo.timezone,
    latencyMs,
    dnsThroughProxy,
    webrtcExitOnly,
    timezoneMismatch: compared && geo.timezone !== profileTimezone,
  };
}

// A DNS probe failure is a false, never an unreachable result: the exit IP read
// already proved the proxy carries traffic.
async function resolveDns(dns: DnsProbe | undefined, dispatcher: Dispatcher | undefined): Promise<boolean> {
  if (!dns) return false;
  try {
    return await dns.resolve(dispatcher);
  } catch {
    return false;
  }
}

export interface HttpProxyCheckerOptions {
  exitIpEchoUrl: string;
  geoBaseUrl: string;
  http?: JsonHttpClient;
  buildGeoUrl?: (baseUrl: string, ip: string) => string;
  // A hostname URL the DNS probe resolves through the proxy (R31). Unset leaves
  // dnsThroughProxy false.
  dnsProbeUrl?: string;
}

// Wire the production check: real HTTP readers and a real proxy dispatcher. A
// proxy with credentials runs through the launch relay.
export function createHttpProxyChecker(options: HttpProxyCheckerOptions): ProxyChecker {
  const http = options.http ?? createJsonHttpClient();
  const direct = createProxyChecker({
    exitIp: createExitIpReader({ echoUrl: options.exitIpEchoUrl, http }),
    geo: createIpGeoLookup({ baseUrl: options.geoBaseUrl, http, buildUrl: options.buildGeoUrl }),
    dispatcherFor: (proxy) => proxyDispatcher(proxy),
    dns: options.dnsProbeUrl ? createDnsProbe({ hostUrl: options.dnsProbeUrl, http }) : undefined,
  });
  return createRelayedProxyChecker(direct);
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function failureOf(error: unknown): Pick<ProxyCheckResult, "error" | "errorCode"> {
  const code = codeOf(error) ?? codeOf((error as { cause?: unknown } | null)?.cause);
  return code === undefined ? { error: messageOf(error) } : { error: messageOf(error), errorCode: code };
}

function codeOf(error: unknown): string | undefined {
  const code = typeof error === "object" && error !== null ? (error as { code?: unknown }).code : undefined;
  return typeof code === "string" ? code : undefined;
}
