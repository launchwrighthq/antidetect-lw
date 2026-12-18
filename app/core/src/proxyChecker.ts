// Build the proxy checker for the daemon (spec section 2.5). With an IP-echo and
// an IP-to-geo service configured (the default), it runs the real check through
// the proxy, and through the local relay when the proxy has credentials. With
// either one set empty, it returns a clear unreachable result instead of a
// silent pass, so the operator sees that no check service is set.

import {
  createHttpProxyChecker,
  webrtcExitOnlyEnforced,
  type ProxyChecker,
  type ProxyCheckResult as CheckerResult,
} from "@antidetect/proxy";
import type { IpIntel } from "@antidetect/contracts";
import type { CoreConfig } from "./config.ts";
import type { ProxyCheckResult } from "./dto.ts";

export function createProxyChecker(config: CoreConfig): ProxyChecker {
  if (config.exitIpEchoUrl && config.geoBaseUrl) {
    // The echo host is a hostname, so resolving it through the proxy proves DNS
    // does not fall back to the local resolver (R31).
    return createHttpProxyChecker({
      exitIpEchoUrl: config.exitIpEchoUrl,
      geoBaseUrl: config.geoBaseUrl,
      dnsProbeUrl: config.exitIpEchoUrl,
    });
  }
  return {
    check: async () => ({
      reachable: false,
      timezoneMismatch: false,
      dnsThroughProxy: false,
      webrtcExitOnly: webrtcExitOnlyEnforced(),
      error: "no proxy check service configured; set ANTIDETECT_EXIT_IP_URL and ANTIDETECT_GEO_URL",
    }),
  };
}

export function checkResultDto(result: CheckerResult): ProxyCheckResult {
  return {
    reachable: result.reachable,
    exitIp: result.exitIp ?? null,
    country: result.country ?? null,
    timezone: result.timezone ?? null,
    timezoneMismatch: result.timezoneMismatch,
    latencyMs: result.latencyMs ?? null,
    dnsThroughProxy: result.dnsThroughProxy,
    webrtcExitOnly: result.webrtcExitOnly,
    error: result.error ?? null,
    intel: result.intel ?? null,
  };
}

// Add the IP intel of the exit to every reachable check (spec D42). The lookup
// runs from the core on the exit IP, not through the proxy.
export function withIpIntel(checker: ProxyChecker, intelFor: (ip: string) => Promise<IpIntel | null>): ProxyChecker {
  return {
    async check(proxy, profileTimezone, signal) {
      const result = await checker.check(proxy, profileTimezone, signal);
      const intel = result.reachable && result.exitIp ? await intelFor(result.exitIp) : null;
      return { ...result, intel };
    },
  };
}
