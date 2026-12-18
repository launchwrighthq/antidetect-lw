import { describe, expect, it } from "vitest";
import { parsePacResult } from "../src/lease/pac.ts";

describe("parsePacResult", () => {
  it("reads PROXY UPSTREAM as the current lease and DIRECT as direct", () => {
    expect(parsePacResult("PROXY UPSTREAM")).toEqual([{ kind: "upstream" }]);
    expect(parsePacResult("DIRECT")).toEqual([{ kind: "direct" }]);
    expect(parsePacResult("  direct  ")).toEqual([{ kind: "direct" }]);
  });

  it("reads PROXY, HTTPS, SOCKS5 and SOCKS entries", () => {
    expect(parsePacResult("PROXY p.test:8080")).toEqual([{ kind: "proxy", type: "HTTP", host: "p.test", port: 8080 }]);
    expect(parsePacResult("HTTPS p.test:443")).toEqual([{ kind: "proxy", type: "HTTPS", host: "p.test", port: 443 }]);
    expect(parsePacResult("SOCKS5 192.0.2.1:1080")).toEqual([
      { kind: "proxy", type: "SOCKS5", host: "192.0.2.1", port: 1080 },
    ]);
    expect(parsePacResult("SOCKS s.test:1080")).toEqual([{ kind: "proxy", type: "SOCKS5", host: "s.test", port: 1080 }]);
    expect(parsePacResult("PROXY [::1]:3128")).toEqual([{ kind: "proxy", type: "HTTP", host: "::1", port: 3128 }]);
  });

  it("reads a list in order", () => {
    expect(parsePacResult("PROXY UPSTREAM; PROXY backup.test:3128;DIRECT")).toEqual([
      { kind: "upstream" },
      { kind: "proxy", type: "HTTP", host: "backup.test", port: 3128 },
      { kind: "direct" },
    ]);
  });

  it("skips malformed entries and keeps the rest", () => {
    const result = parsePacResult(
      "PROXY; PROXY nohost; PROXY h.test:0; PROXY h.test:70000; FTP f.test:21; DIRECT now; HTTPS UPSTREAM; ; SOCKS5 ok.test:1080",
    );
    expect(result).toEqual([{ kind: "proxy", type: "SOCKS5", host: "ok.test", port: 1080 }]);
    expect(parsePacResult("")).toEqual([]);
  });
});
