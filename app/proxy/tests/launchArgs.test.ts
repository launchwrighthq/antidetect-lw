import { describe, expect, it } from "vitest";
import type { ProxyConfig } from "@antidetect/contracts";
import { proxyLaunchArgs } from "../src/index.ts";

function proxy(type: ProxyConfig["type"]): ProxyConfig {
  return { type, host: "proxy.example", port: 9000 };
}

describe("proxy launch args", () => {
  it("forces a SOCKS5 proxy, loopback routing and no WebRTC leak", () => {
    const args = proxyLaunchArgs({ proxy: proxy("SOCKS5") });
    expect(args).toContain("--proxy-server=socks5://proxy.example:9000");
    expect(args).toContain("--proxy-bypass-list=<-loopback>");
    expect(args).toContain("--webrtc-ip-handling-policy=disable_non_proxied_udp");
  });

  it("uses the http scheme for an HTTP proxy", () => {
    const args = proxyLaunchArgs({ proxy: proxy("HTTP") });
    expect(args).toContain("--proxy-server=http://proxy.example:9000");
  });

  it("points an SSH proxy at its local SOCKS tunnel", () => {
    const args = proxyLaunchArgs({ proxy: proxy("SSH"), tunnel: { host: "127.0.0.1", port: 1080 } });
    expect(args).toContain("--proxy-server=socks5://127.0.0.1:1080");
    expect(args).toContain("--webrtc-ip-handling-policy=disable_non_proxied_udp");
  });

  it("gives WireGuard no proxy server and a tunnel-only WebRTC policy", () => {
    const args = proxyLaunchArgs({ proxy: proxy("WIREGUARD") });
    expect(args.some((arg) => arg.startsWith("--proxy-server="))).toBe(false);
    expect(args).toContain("--webrtc-ip-handling-policy=default_public_interface_only");
  });
});
