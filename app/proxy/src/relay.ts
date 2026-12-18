// A per-launch local proxy relay. Chrome's --proxy-server carries no
// username or password, so a launch with an authenticated proxy points the
// engine at this relay instead. The relay listens on 127.0.0.1 on an ephemeral
// port, takes Chrome's CONNECT tunnels and plain HTTP requests, and forwards
// each one through the upstream proxy with the stored credentials.
//
// The relay never answers 407 to Chrome, so the browser never shows a proxy
// login prompt. An upstream failure reaches Chrome as 502 with an empty body.
// It never logs. A failure goes to onUpstreamError without the credentials.
//
// With a lease manager in place of a fixed upstream (spec 2.3, 2.5), each new
// tunnel or request follows the PAC route of the manager. An upstream failure
// renews the lease and the relay retries once. Open tunnels keep their upstream.

import type { ProxyConfig } from "@antidetect/contracts";
import type { LocalEndpoint } from "./proxyModel.ts";
import { isLeaseManager, type DirectConnect } from "./leaseRoute.ts";
import type { LeaseManager } from "./lease/types.ts";
import { createUpstreamForwarder } from "./relayForwarder.ts";
import { createSocketSet, listenRelay, RELAY_HOST } from "./relayListener.ts";
import { proxyLabel } from "./upstreamTunnel.ts";

export { directAllowed, leaseFaultOf } from "./leaseRoute.ts";

export interface ProxyRelay {
  endpoint: LocalEndpoint;
  // The relay as a plain HTTP proxy with no credentials: the config the engine
  // and the proxy check point at.
  proxy: ProxyConfig;
  close(): Promise<void>;
}

export interface ProxyRelayOptions {
  onUpstreamError?: (error: Error) => void;
  // Opens a socket straight to the target of a DIRECT route. Tests count calls.
  directConnect?: DirectConnect;
}

// The proxy types that a relay can forward to. SSH and WireGuard need a tunnel.
export function relayableType(proxy: ProxyConfig): boolean {
  return proxy.type === "HTTP" || proxy.type === "HTTPS" || proxy.type === "SOCKS5";
}

// HTTP, HTTPS and SOCKS5 with a username need the relay. Without one, Chrome
// reaches the proxy directly. SSH and WireGuard have their own local tunnel.
export function relayRequired(proxy: ProxyConfig): boolean {
  return relayableType(proxy) && typeof proxy.username === "string" && proxy.username.length > 0;
}

export async function startProxyRelay(
  upstream: ProxyConfig | LeaseManager,
  options: ProxyRelayOptions = {},
): Promise<ProxyRelay> {
  if (!isLeaseManager(upstream) && !relayRequired(upstream)) {
    throw new Error(`the relay serves an HTTP, HTTPS or SOCKS5 proxy with a username, not ${proxyLabel(upstream)}`);
  }
  const sockets = createSocketSet();
  const forwarder = createUpstreamForwarder(upstream, { ...options, track: (socket) => sockets.add(socket) });
  const { port, close } = await listenRelay(forwarder, sockets);
  return {
    endpoint: { host: RELAY_HOST, port },
    proxy: { type: "HTTP", host: RELAY_HOST, port },
    close,
  };
}
