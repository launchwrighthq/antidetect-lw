// Build an undici dispatcher that routes one HTTP request through the proxy. The
// proxy check uses it to read the exit IP and run IP-to-geo from behind the
// proxy. SSH points at its started local SOCKS endpoint. WireGuard carries
// traffic through the bound tunnel, so it has no HTTP dispatcher.

import { ProxyAgent, Socks5ProxyAgent, type Dispatcher } from "undici";
import type { ProxyConfig } from "@antidetect/contracts";
import { proxyTransport, type LocalEndpoint } from "./proxyModel.ts";

export function proxyDispatcher(proxy: ProxyConfig, tunnel?: LocalEndpoint): Dispatcher {
  const transport = proxyTransport(proxy.type);
  switch (transport) {
    case "http-proxy":
    case "https-proxy": {
      const scheme = transport === "https-proxy" ? "https" : "http";
      const token = basicToken(proxy);
      const uri = `${scheme}://${proxy.host}:${proxy.port}`;
      return token ? new ProxyAgent({ uri, token }) : new ProxyAgent({ uri });
    }
    case "socks5-proxy":
      return new Socks5ProxyAgent(`socks5://${proxy.host}:${proxy.port}`, socksCredentials(proxy));
    case "local-socks-tunnel": {
      if (!tunnel) {
        throw new Error("SSH proxy needs its local SOCKS tunnel endpoint before a check");
      }
      return new Socks5ProxyAgent(`socks5://${tunnel.host}:${tunnel.port}`, socksCredentials(proxy));
    }
    case "bound-tunnel":
      throw new Error("WireGuard carries traffic through the bound tunnel, not an HTTP dispatcher");
  }
}

function basicToken(proxy: ProxyConfig): string | undefined {
  if (!proxy.username) return undefined;
  const raw = `${proxy.username}:${proxy.password ?? ""}`;
  return `Basic ${Buffer.from(raw, "utf8").toString("base64")}`;
}

function socksCredentials(proxy: ProxyConfig): { username?: string; password?: string } | undefined {
  if (!proxy.username) return undefined;
  return { username: proxy.username, password: proxy.password };
}
