// The proxy model (spec section 2.5, D17). It maps each proxy type to the way
// the engine reaches it. HTTP, HTTPS and SOCKS5 are direct proxy servers. SSH
// opens a local SOCKS tunnel the engine points at. WireGuard raises a userspace
// tunnel the engine binds to, so it carries traffic itself with no proxy server.

import type { ProxyConfig, ProxyType } from "@antidetect/contracts";

export type ProxyTransport =
  | "http-proxy"
  | "https-proxy"
  | "socks5-proxy"
  | "local-socks-tunnel"
  | "bound-tunnel";

export interface LocalEndpoint {
  host: string;
  port: number;
}

// proxyServer is the value the engine --proxy-server flag takes, or null for a
// bound tunnel that needs no proxy server.
export interface ResolvedProxyEndpoint {
  transport: ProxyTransport;
  proxyServer: string | null;
}

const TRANSPORT_BY_TYPE: Record<ProxyType, ProxyTransport> = {
  HTTP: "http-proxy",
  HTTPS: "https-proxy",
  SOCKS5: "socks5-proxy",
  SSH: "local-socks-tunnel",
  WIREGUARD: "bound-tunnel",
};

export function proxyTransport(type: ProxyType): ProxyTransport {
  return TRANSPORT_BY_TYPE[type];
}

// SSH and WireGuard need a running tunnel before the engine can reach the proxy.
export function requiresTunnel(type: ProxyType): boolean {
  return type === "SSH" || type === "WIREGUARD";
}

function directScheme(transport: ProxyTransport): string {
  switch (transport) {
    case "http-proxy":
      return "http";
    case "https-proxy":
      return "https";
    case "socks5-proxy":
      return "socks5";
    case "local-socks-tunnel":
    case "bound-tunnel":
      return "";
  }
}

// Resolve how the engine reaches the proxy. A SSH proxy needs its started local
// SOCKS endpoint. A WireGuard proxy carries traffic through the bound tunnel.
export function resolveProxyEndpoint(proxy: ProxyConfig, tunnel?: LocalEndpoint): ResolvedProxyEndpoint {
  const transport = proxyTransport(proxy.type);
  if (transport === "bound-tunnel") {
    return { transport, proxyServer: null };
  }
  if (transport === "local-socks-tunnel") {
    if (!tunnel) {
      throw new Error(`proxy type ${proxy.type} needs a local SOCKS tunnel endpoint before launch`);
    }
    return { transport, proxyServer: `socks5://${tunnel.host}:${tunnel.port}` };
  }
  return { transport, proxyServer: `${directScheme(transport)}://${proxy.host}:${proxy.port}` };
}
