// D5, 2.7: only a fixed HTTP or SOCKS5 upstream proxy with a host, a port and
// a login reaches a provider task; every other launch gives no proxy.

import { describe, expect, it } from "vitest";
import type { ProxyConfig } from "@antidetect/contracts";
import { launchProxyOf, solverProxyOf } from "../../src/solvers/launchProxy.ts";

const base: ProxyConfig = { type: "HTTP", host: "203.0.113.9", port: 8080, username: "user", password: "pw" };

describe("launch proxy of a provider task", () => {
  it("gives an HTTP or SOCKS5 proxy with a login", () => {
    expect(solverProxyOf(base)).toEqual({ scheme: "http", host: "203.0.113.9", port: 8080, login: "user", password: "pw" });
    expect(solverProxyOf({ ...base, type: "SOCKS5", password: undefined })).toEqual({ scheme: "socks5", host: "203.0.113.9", port: 8080, login: "user" });
  });

  it.each<[string, ProxyConfig | null | undefined]>([
    ["no proxy", null],
    ["a session double with no field", undefined],
    ["a proxy with no login", { ...base, username: undefined }],
    ["an HTTPS proxy", { ...base, type: "HTTPS" }],
    ["an SSH tunnel", { ...base, type: "SSH" }],
  ])("gives no proxy for %s", (_name, config) => {
    expect(solverProxyOf(config)).toBeUndefined();
  });

  it("reads the fixed proxy and the user agent of a session", () => {
    expect(launchProxyOf({ fixedProxy: base, userAgent: "Mozilla/5.0 X" })).toEqual({ proxy: solverProxyOf(base), userAgent: "Mozilla/5.0 X" });
    expect(launchProxyOf({})).toEqual({ proxy: undefined, userAgent: "" });
  });
});
