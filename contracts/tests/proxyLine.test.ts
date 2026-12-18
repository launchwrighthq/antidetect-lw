import { describe, expect, it } from "vitest";
import { ACCEPTED_FORMATS, isValidHost, parseProxy, proxyEndpointLabel } from "../src/index.ts";
import { PROXY_LINE_CASES } from "./proxyLineCases.ts";

function parsed(text: string) {
  const result = parseProxy(text);
  if (!result.ok) throw new Error(`expected a parse, got: ${result.error}`);
  return result.proxy;
}

function failure(text: string): string {
  const result = parseProxy(text);
  if (result.ok) throw new Error(`expected a failure for ${text}`);
  return result.error;
}

describe("PROXY_LINE_CASES", () => {
  it.each(PROXY_LINE_CASES)("parses $line", ({ line, expected }) => {
    expect(parsed(line)).toEqual(expected);
  });

  it("covers every scheme and plain form of ACCEPTED_FORMATS", () => {
    const lines = PROXY_LINE_CASES.map((c) => c.line.trim());
    expect(lines.some((l) => l.startsWith("http://"))).toBe(true);
    expect(lines.some((l) => l.startsWith("https://"))).toBe(true);
    expect(lines.some((l) => l.startsWith("socks5://"))).toBe(true);
    expect(lines.some((l) => /^[^:@]+:\d+$/.test(l))).toBe(true);
    expect(lines.some((l) => /^[^:@/]+:\d+:[^:]+:.+$/.test(l))).toBe(true);
    expect(lines.some((l) => !l.includes("://") && l.includes("@"))).toBe(true);
    expect(ACCEPTED_FORMATS).toContain("host:port:user:pass");
  });
});

describe("parseProxy URL form", () => {
  it("ignores a trailing slash", () => {
    expect(parsed("http://proxy.example.com:8080/").port).toBe(8080);
  });

  it("refuses an unknown scheme", () => {
    expect(failure("ftp://host:21")).toMatch(/Unsupported proxy type "ftp"/);
  });

  it("refuses a broken percent escape", () => {
    expect(failure("http://u:%zz@host.example:80")).toMatch(/broken percent escape/);
  });
});

describe("parseProxy plain forms", () => {
  it("leaves the type out of a line with no scheme", () => {
    expect(parsed("203.0.113.7:3128").type).toBeUndefined();
    expect(parsed("203.0.113.8:8000:u8:pw8").type).toBeUndefined();
  });
});

describe("parseProxy validation", () => {
  it("checks the port range", () => {
    expect(failure("host.example:0")).toMatch(/from 1 to 65535/);
    expect(failure("host.example:65536")).toMatch(/from 1 to 65535/);
    expect(failure("host.example:80a")).toMatch(/from 1 to 65535/);
    expect(parsed("host.example:65535").port).toBe(65535);
    expect(parsed("host.example:1").port).toBe(1);
  });

  it("refuses an IPv4 address with a bad octet or a short form", () => {
    expect(failure("256.1.1.1:80")).toMatch(/not a valid host/);
    expect(failure("1.2.3:80")).toMatch(/not a valid host/);
  });

  it("refuses a hostname with a bad label", () => {
    expect(failure("-bad.example:80")).toMatch(/not a valid host/);
    expect(failure("bad_host.example:80")).toMatch(/not a valid host/);
    expect(isValidHost("bad_host.example")).toBe(false);
    expect(isValidHost("ok-host.example")).toBe(true);
  });

  it("names the accepted formats for an unknown line", () => {
    for (const text of ["", "just-a-host", "host:80:user", "host.example:80@x"]) {
      expect(failure(text)).toMatch(/Unknown proxy format.*host:port:user:pass/);
    }
  });
});

describe("proxyEndpointLabel", () => {
  it("gives the type and the endpoint with no credentials", () => {
    const proxy = { type: "SOCKS5" as const, host: "203.0.113.7", port: 1080, username: "u7", password: "pw7" };
    const label = proxyEndpointLabel(proxy);
    expect(label).toBe("SOCKS5 203.0.113.7:1080");
    expect(label).not.toContain("u7");
    expect(label).not.toContain("pw7");
  });
});
