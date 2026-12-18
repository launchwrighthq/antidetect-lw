// Run the proxy check through the same local relay a launch uses (relay.ts), so
// a check proves the path the browser takes, credentials included. A proxy that
// needs no relay goes straight to the inner check. When the check fails, the
// upstream reason the relay saw, such as rejected credentials, replaces the
// generic client error.

import type { ProxyChecker } from "./check.ts";
import { relayRequired, startProxyRelay } from "./relay.ts";
import { webrtcExitOnlyEnforced } from "./launchArgs.ts";

export function createRelayedProxyChecker(inner: ProxyChecker, startRelay = startProxyRelay): ProxyChecker {
  return {
    async check(proxy, profileTimezone, signal) {
      if (!relayRequired(proxy)) return inner.check(proxy, profileTimezone, signal);
      const upstreamErrors: string[] = [];
      let relay;
      try {
        relay = await startRelay(proxy, { onUpstreamError: (error) => upstreamErrors.push(error.message) });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return {
          reachable: false,
          timezoneMismatch: false,
          dnsThroughProxy: false,
          webrtcExitOnly: webrtcExitOnlyEnforced(),
          error: `the local proxy relay did not start: ${message}`,
        };
      }
      try {
        const result = await inner.check(relay.proxy, profileTimezone, signal);
        const upstreamError = upstreamErrors[0];
        return result.error !== undefined && upstreamError !== undefined ? { ...result, error: upstreamError } : result;
      } finally {
        await relay.close();
      }
    },
  };
}
