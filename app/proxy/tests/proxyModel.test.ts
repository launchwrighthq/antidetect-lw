import { describe, expect, it } from "vitest";
import type { ProxyConfig } from "@antidetect/contracts";
import { proxyTransport, requiresTunnel, resolveProxyEndpoint } from "../src/index.ts";

function proxy(type: ProxyConfig["type"]): ProxyConfig {
  return { type, host: "proxy.example", port: 9000 };
}

describe("proxy model", () => {
  it("maps each type to its transport", () => {
    expect(proxyTransport("HTTP")).toBe("http-proxy");
    expect(proxyTransport("HTTPS")).toBe("https-proxy");
    expect(proxyTransport("SOCKS5")).toBe("socks5-proxy");
    expect(proxyTransport("SSH")).toBe("local-socks-tunnel");
    expect(proxyTransport("WIREGUARD")).toBe("bound-tunnel");
  });

  it("marks SSH and WireGuard as needing a tunnel", () => {
    expect(requiresTunnel("SSH")).toBe(true);
    expect(requiresTunnel("WIREGUARD")).toBe(true);
    expect(requiresTunnel("SOCKS5")).toBe(false);
  });

  it("resolves a direct proxy server for HTTP, HTTPS and SOCKS5", () => {
    expect(resolveProxyEndpoint(proxy("HTTP")).proxyServer).toBe("http://proxy.example:9000");
    expect(resolveProxyEndpoint(proxy("HTTPS")).proxyServer).toBe("https://proxy.example:9000");
    expect(resolveProxyEndpoint(proxy("SOCKS5")).proxyServer).toBe("socks5://proxy.example:9000");
  });

  it("points SSH at its local SOCKS tunnel endpoint", () => {
    const endpoint = resolveProxyEndpoint(proxy("SSH"), { host: "127.0.0.1", port: 1080 });
    expect(endpoint.proxyServer).toBe("socks5://127.0.0.1:1080");
  });

  it("refuses to resolve an SSH proxy without a tunnel endpoint", () => {
    expect(() => resolveProxyEndpoint(proxy("SSH"))).toThrow(/needs a local SOCKS tunnel endpoint/);
  });

  it("resolves WireGuard to a bound tunnel with no proxy server", () => {
    const endpoint = resolveProxyEndpoint(proxy("WIREGUARD"));
    expect(endpoint.transport).toBe("bound-tunnel");
    expect(endpoint.proxyServer).toBeNull();
  });
});
