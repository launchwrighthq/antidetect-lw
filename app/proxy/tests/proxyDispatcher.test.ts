import { describe, expect, it } from "vitest";
import type { Dispatcher } from "undici";
import type { ProxyConfig } from "@antidetect/contracts";
import { proxyDispatcher } from "../src/index.ts";

function proxy(type: ProxyConfig["type"], extra?: Partial<ProxyConfig>): ProxyConfig {
  return { type, host: "proxy.example", port: 9000, ...extra };
}

async function close(dispatcher: Dispatcher): Promise<void> {
  await dispatcher.close();
}

describe("proxy dispatcher", () => {
  it("builds a ProxyAgent for an HTTP proxy", async () => {
    const dispatcher = proxyDispatcher(proxy("HTTP", { username: "u", password: "p" }));
    expect(dispatcher.constructor.name).toBe("ProxyAgent");
    await close(dispatcher);
  });

  it("builds a Socks5ProxyAgent for a SOCKS5 proxy", async () => {
    const dispatcher = proxyDispatcher(proxy("SOCKS5"));
    expect(dispatcher.constructor.name).toBe("Socks5ProxyAgent");
    await close(dispatcher);
  });

  it("builds a Socks5ProxyAgent at the local endpoint for an SSH proxy", async () => {
    const dispatcher = proxyDispatcher(proxy("SSH"), { host: "127.0.0.1", port: 1080 });
    expect(dispatcher.constructor.name).toBe("Socks5ProxyAgent");
    await close(dispatcher);
  });

  it("refuses an SSH proxy without a local tunnel endpoint", () => {
    expect(() => proxyDispatcher(proxy("SSH"))).toThrow(/local SOCKS tunnel endpoint/);
  });

  it("refuses a WireGuard proxy, which has no HTTP dispatcher", () => {
    expect(() => proxyDispatcher(proxy("WIREGUARD"))).toThrow(/bound tunnel/);
  });
});
