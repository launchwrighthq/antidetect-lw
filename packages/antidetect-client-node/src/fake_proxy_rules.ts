// The domain and tab proxies of a FakeSession (tab-and-domain-proxy spec 2.2, 2.3). Every proxy that
// parses answers: its rule is ok at once, with an exit address of the fake. A rule of a tab sits on
// its page, so a popup shares the rule of its opener.

import { isIP } from "node:net";
import type { ToolArgs } from "./driver.ts";
import { AntidetectError, DomainTaken, InvalidDomain, InvalidProxy, TooManyRules } from "./errors.ts";
import type { Handler } from "./fake_answers.ts";
import type { FakeTabSet } from "./fake_tabs.ts";
import type { ProxyRuleDto, ProxyRuleKind, ProxyRuleProxy, ProxyRulesDto, SetDomainProxyResult, TabInfo } from "./types/results.ts";

const MAX_RULES = 50;
const MAX_DOMAINS = 50;
const SCHEMES: ReadonlyMap<string, string> = new Map([
  ["http", "HTTP"],
  ["https", "HTTPS"],
  ["socks5", "SOCKS5"],
  ["socks5h", "SOCKS5"],
]);
const STATIC_TYPES: readonly unknown[] = ["HTTP", "HTTPS", "SOCKS5"];
const HOST_LABEL = /^[a-z0-9_]([a-z0-9_-]*[a-z0-9_])?$/;
const DEFAULT_COUNTRY = "US";

/** A rule with no tabs: the tab set knows which pages hold it. */
export type FakeProxyRule = Omit<ProxyRuleDto, "tabs" | "proxy"> & { proxy: ProxyRuleProxy };

export class FakeProxyRules {
  /** The profile proxy of list_proxies, which FakeClient sets. */
  profile: ProxyRulesDto["profile"] = null;
  readonly #tabSet: FakeTabSet;
  #domainRules: FakeProxyRule[] = [];
  #count = 0;

  constructor(tabSet: FakeTabSet) {
    this.#tabSet = tabSet;
  }

  tools(): Record<string, Handler> {
    return {
      set_tab_proxy: (args) => this.#setTab(args),
      clear_tab_proxy: (args) => this.#clearTab(args),
      set_domain_proxy: (args) => this.#setDomain(args),
      clear_domain_proxy: (args) => this.#clearDomain(args),
      list_proxies: () => this.#list(),
    };
  }

  /** The rule of a tab that takes proxy, or the error that refuses it. */
  newTabRule(proxy: unknown): FakeProxyRule {
    const dto = proxyDto(proxy);
    if (this.#tabRules().length >= MAX_RULES) throw tooMany("tab");
    return this.#rule("tab", [], dto);
  }

  #setTab(args: ToolArgs): { tab: TabInfo } & SetDomainProxyResult {
    const tabId = String(args.tab);
    this.#tabSet.normalPage(tabId);
    const rule = this.newTabRule(args.proxy);
    this.#tabSet.setProxyRule(tabId, rule);
    return { tab: this.#tabSet.info(tabId), ...this.#setResult(rule) };
  }

  #clearTab(args: ToolArgs): { tab: TabInfo } {
    this.#tabSet.setProxyRule(String(args.tab), null);
    return { tab: this.#tabSet.info(String(args.tab)) };
  }

  #setDomain(args: ToolArgs): SetDomainProxyResult {
    const domains = ruleDomains(args.domains as string[]);
    const proxy = proxyDto(args.proxy);
    const same = this.#domainRules.find((rule) => rule.domains.length === domains.length && domains.every((domain) => rule.domains.includes(domain)));
    if (same !== undefined) {
      Object.assign(same, { proxy, ...this.#exit(proxy) });
      return this.#setResult(same);
    }
    const taken = domains.find((domain) => this.#domainRules.some((rule) => rule.domains.includes(domain)));
    if (taken !== undefined) throw new DomainTaken("domain_taken", `${taken} is in another rule`, 422);
    if (this.#domainRules.length >= MAX_RULES) throw tooMany("domain");
    const rule = this.#rule("domain", domains, proxy);
    this.#domainRules.push(rule);
    return this.#setResult(rule);
  }

  #clearDomain(args: ToolArgs): { removed: string[] } {
    const held = this.#domainRules.flatMap((rule) => rule.domains);
    const removed = ruleDomains(args.domains as string[]).filter((domain) => held.includes(domain));
    for (const rule of this.#domainRules) rule.domains = rule.domains.filter((domain) => !removed.includes(domain));
    this.#domainRules = this.#domainRules.filter((rule) => rule.domains.length > 0);
    return { removed };
  }

  #list(): ProxyRulesDto {
    return {
      profile: this.profile,
      domainRules: this.#domainRules.map((rule) => this.#dto(rule)),
      tabRules: this.#tabRules().map((rule) => this.#dto(rule)),
    };
  }

  #tabRules(): FakeProxyRule[] {
    return [...new Set(this.#tabSet.proxyRules().map(([, rule]) => rule))];
  }

  #rule(kind: ProxyRuleKind, domains: string[], proxy: ProxyRuleProxy): FakeProxyRule {
    this.#count += 1;
    return { id: `rule-${this.#count}`, kind, domains, proxy, state: "ok", reason: null, ...this.#exit(proxy) };
  }

  #exit(proxy: ProxyRuleProxy): { exitIp: string; exitCountry: string } {
    return { exitIp: `203.0.113.${(this.#count % 254) + 1}`, exitCountry: proxy.country ?? DEFAULT_COUNTRY };
  }

  #dto(rule: FakeProxyRule): ProxyRuleDto {
    const tabs = this.#tabSet.proxyRules().flatMap(([tabId, held]) => (held === rule ? [tabId] : []));
    return { ...rule, domains: [...rule.domains], tabs, proxy: { ...rule.proxy } };
  }

  #setResult(rule: FakeProxyRule): SetDomainProxyResult {
    return { rule: this.#dto(rule), exitIp: rule.exitIp, exitCountry: rule.exitCountry, warnings: [] };
  }
}

/** A tool argument as an answer shows it. No error repeats the value. */
function proxyDto(argument: unknown): ProxyRuleProxy {
  const proxy = typeof argument === "string" ? parseLine(argument) : (argument as Record<string, unknown>);
  const source = proxy.source ?? "static";
  if (source === "static") return staticDto(proxy);
  const name = String(source === "provider" ? proxy.provider : proxy.scriptId);
  const country = proxy.country === undefined ? null : String(proxy.country).toUpperCase();
  const { country: _country, params: _params, ...kept } = proxy;
  return { ...kept, label: country === null ? name : `${name} ${country}`, country } as ProxyRuleProxy;
}

function staticDto(proxy: Record<string, unknown>): ProxyRuleProxy {
  const { type, host, port } = proxy as { type: string; host: string; port: number };
  if (!STATIC_TYPES.includes(type) || !host || !(port >= 1 && port <= 65535)) throw invalidProxy();
  return { source: "static", label: `${type} ${host}:${port}`, type, host, port, hasLogin: Boolean(proxy.username) };
}

/** scheme://user:pass@host:port, user:pass@host:port, host:port or host:port:user:pass. */
function parseLine(line: string): Record<string, unknown> {
  const [, scheme, rest] = /^(?:(.*):\/\/)?(.*?)\/*$/s.exec(line.trim())!;
  const at = rest!.lastIndexOf("@");
  const endpoint = rest!.slice(at + 1);
  const type = scheme === undefined ? "HTTP" : SCHEMES.get(scheme.toLowerCase());
  const parts = endpoint.split(":");
  const colonForm = at < 0 && parts.length >= 4 && !endpoint.startsWith("[");
  const host = colonForm ? parts[0] : parts.slice(0, -1).join(":");
  const port = colonForm ? parts[1]! : parts.at(-1)!;
  if (type === undefined || !host || !/^\d+$/.test(port)) throw invalidProxy();
  const username = colonForm ? parts[2] : rest!.slice(0, Math.max(at, 0)).split(":")[0];
  return { type, host, port: Number(port), username };
}

function invalidProxy(): InvalidProxy {
  return new InvalidProxy("invalid_proxy", "the proxy does not parse; use http://host:port", 422);
}

function ruleDomains(names: readonly string[]): string[] {
  if (names.length < 1 || names.length > MAX_DOMAINS) throw new AntidetectError("invalid_argument", `domains holds 1 to ${MAX_DOMAINS} names`, 400);
  const domains = names.map((name, index) => {
    const domain = ruleDomain(name);
    if (domain === null) throw new InvalidDomain("invalid_domain", `domains[${index}] is not a name such as example.com`, 422);
    return domain;
  });
  return [...new Set(domains)];
}

/** The saved form of a domain: the host of a URL, with no leading "*.", in punycode. */
function ruleDomain(text: string): string | null {
  const [, scheme, rest] = /^(?:(.*):\/\/)?(.*)$/s.exec(text.trim())!;
  const [authority, ...path] = rest!.split(/[/?#]/);
  if (path.length > 0 && scheme === undefined) return null;
  const name = authority!.replace(/^\[|\]$/g, "").replace(/^\*\./, "");
  if (isIP(name) !== 0) return name.toLowerCase();
  if (/[\s:@\\]/.test(name) || !URL.canParse(`http://${name}/`)) return null;
  const domain = new URL(`http://${name}/`).hostname.replace(/\.$/, "");
  return domain.split(".").every((label) => HOST_LABEL.test(label)) ? domain : null;
}

function tooMany(kind: ProxyRuleKind): TooManyRules {
  return new TooManyRules("too_many_rules", `the profile holds ${MAX_RULES} ${kind} rules`, 422);
}
