// Run the proxy check through the same local relay a launch uses (relay.ts), so
// a check proves the path the browser takes, credentials included. A proxy that
// needs no relay goes straight to the inner check. When the check fails, the
// upstream reason the relay saw, such as rejected credentials, replaces the
// generic client error.

import type { ProxyChecker, ProxyCheckResult } from "./check.ts";
import { relayRequired, startProxyRelay } from "./relay.ts";
import { webrtcExitOnlyEnforced } from "./launchArgs.ts";
import { UpstreamProxyError } from "./upstreamTunnel.ts";

export function createRelayedProxyChecker(inner: ProxyChecker, startRelay = startProxyRelay): ProxyChecker {
  return {
    async check(proxy, profileTimezone, signal) {
      if (!relayRequired(proxy)) return inner.check(proxy, profileTimezone, signal);
      const upstreamErrors: Error[] = [];
      let relay;
      try {
        relay = await startRelay(proxy, { onUpstreamError: (error) => upstreamErrors.push(error) });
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
        return result.error !== undefined && upstreamError !== undefined ? withUpstreamError(result, upstreamError) : result;
      } finally {
        await relay.close();
      }
    },
  };
}

// The code of the inner check belongs to the hop to the local relay, so the upstream code and
// status replace it.
function withUpstreamError(result: ProxyCheckResult, upstream: Error): ProxyCheckResult {
  const { errorCode: _localCode, errorStatus: _localStatus, ...rest } = result;
  const merged: ProxyCheckResult = { ...rest, error: upstream.message };
  if (upstream instanceof UpstreamProxyError) {
    if (upstream.code !== undefined) merged.errorCode = upstream.code;
    if (upstream.status !== undefined) merged.errorStatus = upstream.status;
  }
  return merged;
}
