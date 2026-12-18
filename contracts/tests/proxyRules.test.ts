import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { normalizeRuleDomain } from "../src/proxyRuleDomain.ts";
import { matchProxyDomain, routeOf, type ProxyRouteDomain } from "../src/proxyRules.ts";

interface MatchCase {
  name: string;
  host: string;
  rule: string | null;
}

// The C++ matcher of the engine reads the same file.
const shared = JSON.parse(readFileSync(new URL("../conformance/proxy-domain-match.json", import.meta.url), "utf8")) as {
  domains: ProxyRouteDomain[];
  cases: MatchCase[];
};

describe("matchProxyDomain", () => {
  it.each(shared.cases)("$name: $host", ({ host, rule }) => {
    expect(matchProxyDomain(host, shared.domains)?.rule ?? null).toBe(rule);
    expect(matchProxyDomain(host, [...shared.domains].reverse())?.rule ?? null).toBe(rule);
  });
});

describe("routeOf", () => {
  const domains = [{ domain: "example.com", rule: "domain-rule" }];

  it("takes the domain rule before the tab rule, and the tab rule before the profile proxy (D1)", () => {
    expect(routeOf("www.example.com", "tab-rule", domains)).toBe("domain-rule");
    expect(routeOf("other.test", "tab-rule", domains)).toBe("tab-rule");
    expect(routeOf("other.test", null, domains)).toBeNull();
  });
});

describe("normalizeRuleDomain", () => {
  it.each([
    ["example.com", "example.com"],
    [" Example.COM. ", "example.com"],
    ["*.example.com", "example.com"],
    ["https://www.example.com/a?b#c", "www.example.com"],
    ["bücher.example", "xn--bcher-kva.example"],
    ["de", "de"],
    ["localhost", "localhost"],
    ["203.0.113.9", "203.0.113.9"],
    ["[2001:DB8::1]", "2001:db8::1"],
    ["2001:db8:0::1", "2001:db8::1"],
    ["https://[2001:db8::1]/", "2001:db8::1"],
  ])("saves %s as %s", (text, domain) => {
    expect(normalizeRuleDomain(text)).toEqual({ ok: true, domain });
  });

  it.each(["", "  ", "example.com:8080", "https://example.com:8080/", "example.com/path", "a b.com", "exa$mple.com", "-a.com", "..", "a..b", "999.1.1.1"])(
    "refuses %j",
    (text) => {
      expect(normalizeRuleDomain(text).ok).toBe(false);
    },
  );

  it.each(["http://user:hunter2@proxy.example:8080", "proxy.example:8080:user:hunter2", "user:hunter2@proxy.example:8080"])(
    "repeats nothing of the pasted proxy line %s",
    (line) => {
      const result = normalizeRuleDomain(line);
      expect(result.ok).toBe(false);
      expect(JSON.stringify(result)).not.toMatch(/hunter2|user|proxy\.example|8080/);
    },
  );
});
