// The refusals of the domains and the proxy of a set call (tab-and-domain-proxy spec 2.9, R4).

import { describe, expect, it } from "vitest";
import type { ProxyInputDeps } from "../../src/proxyInputCheck.ts";
import { readRuleDomains, readRuleProxy } from "../../src/proxyRules/ruleInput.ts";
import { unprocessable } from "../../src/errors.ts";

const LINE = "gw.example.com:8080:bob:s3cretpw";
const URL_LINE = "http://bob:s3cretpw@gw.example.com:8080";

const deps: ProxyInputDeps = {
  proxyScripts: { exists: (id) => id === "saved" },
  proxyAccounts: {
    resolve: (provider, slug) => {
      throw unprocessable(`the ${provider} account ${slug} does not exist`);
    },
  },
};

function refusal(run: () => unknown): { code: unknown; message: string } {
  try {
    run();
  } catch (error) {
    return { code: (error as { code?: unknown }).code, message: (error as Error).message };
  }
  throw new Error("the input was not refused");
}

describe("readRuleDomains", () => {
  it.each([
    LINE,
    URL_LINE,
    "socks5://gw.example.com:1080:bob:s3cretpw",
    "10.0.0.1:8080:bob:s3cretpw",
    "gw.example.com:8080:bob:s3cretpw/w?x",
    "bob:s3cretpw",
  ])("names the position of %s and not the value", (text) => {
    const { code, message } = refusal(() => readRuleDomains(["shop.example.com", text]));
    expect(code).toBe("invalid_domain");
    expect(message).toMatch(/^domains\[1\] is not a domain/);
    expect(message).not.toMatch(/bob|s3cretpw|gw\.example/);
  });
});

describe("readRuleProxy", () => {
  const script = { source: "script", scriptId: "saved" };
  const provider = { source: "provider", provider: "webshare", country: "DE" };

  it.each([
    ["proxy.scriptId", { ...script, scriptId: URL_LINE }],
    ["proxy.country", { ...script, country: URL_LINE }],
    ["proxy.policy.onLaunch", { ...script, policy: { onLaunch: URL_LINE } }],
    ["proxy.gate.probes", { ...script, gate: { probes: [URL_LINE] } }],
    ["proxy.gate.intel.reject", { ...script, gate: { probes: ["intel"], intel: { reject: [URL_LINE] } } }],
    ["proxy.gate.onUnknown", { ...script, gate: { probes: ["intel"], onUnknown: { [URL_LINE]: "pass" } } }],
    ["proxy.gate.onUnknown.intel", { ...script, gate: { probes: ["intel"], onUnknown: { intel: URL_LINE } } }],
    ["proxy.provider", { ...provider, provider: URL_LINE }],
    ["proxy.account", { ...provider, account: URL_LINE }],
    ["proxy.account", { ...provider, account: "s3cretpw" }],
  ])("names %s and not its value", (field, input) => {
    const { code, message } = refusal(() => readRuleProxy(input, deps));
    expect(code).toBe("invalid_proxy");
    expect(message.startsWith(`${field} `), message).toBe(true);
    expect(message).not.toMatch(/bob|s3cretpw|gw\.example/);
  });

  it("keeps the fix of a setting that names one", () => {
    expect(refusal(() => readRuleProxy({ ...provider, country: "Germany" }, deps)).message).toBe(
      "proxy.country is not valid; set a 2-letter ISO code such as US",
    );
  });
});
