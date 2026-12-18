// The domains, the proxy and the list of a set call (tab-and-domain-proxy spec 2.2, 2.9). The proxy is
// a proxy line or the proxy object of PATCH /api/profiles/:id. A refusal names the field and
// never repeats a proxy line or a login.

import {
  isValidHost,
  normalizeRuleDomain,
  parseProxy,
  PROXY_RULE_DOMAINS_MAX,
  type ProxyType,
} from "@antidetect/contracts";
import { badRequest, HttpError } from "../errors.ts";
import { proxyInputFromLine } from "../proxyAssign.ts";
import { storedProxyInput, type ProxyInputDeps } from "../proxyInputCheck.ts";
import { isSourceInput } from "../proxySourceConfig.ts";
import type { ProxyProvider, StaticProxyInput, StoredProxyInput } from "../proxyStore.ts";
import { ofEntry, ruleError } from "./ruleErrors.ts";

// A rule relay serves these. SSH and WireGuard are out of scope (spec 1.5).
const RULE_PROXY_TYPES: readonly string[] = ["HTTP", "HTTPS", "SOCKS5"];
const PROVIDERS: readonly string[] = ["iproyal", "webshare", "dataimpulse"];

function invalidProxy(message: string, cause?: unknown): HttpError {
  return ruleError("invalid_proxy", message, cause);
}

// A field whose value is wrong is named without the value: a client can put a whole proxy
// line into any field.
function readText(input: Record<string, unknown>, field: "username" | "password"): string | undefined {
  const value = input[field];
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string") throw invalidProxy(`proxy.${field} is not a string`);
  return value;
}

function readStatic(input: Record<string, unknown>): StaticProxyInput {
  if (input.source !== undefined && input.source !== "static") {
    throw invalidProxy('proxy.source is not "static", "provider" or "script"');
  }
  if (typeof input.type !== "string" || !RULE_PROXY_TYPES.includes(input.type)) {
    throw invalidProxy("proxy.type is not HTTP, HTTPS or SOCKS5; a tab or domain proxy takes no other type");
  }
  if (typeof input.host !== "string" || !isValidHost(input.host)) throw invalidProxy("proxy.host is not a host name or an IP address");
  const port = input.port;
  if (typeof port !== "number" || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw invalidProxy("proxy.port is not a whole number from 1 to 65535");
  }
  if (input.gate !== undefined && input.gate !== null) throw invalidProxy("proxy.gate applies to a provider or script source only");
  const proxy: StaticProxyInput = { type: input.type as ProxyType, host: input.host, port };
  const username = readText(input, "username");
  const password = readText(input, "password");
  if (username !== undefined) proxy.username = username;
  if (password !== undefined) proxy.password = password;
  if (PROVIDERS.includes(input.provider as string)) proxy.provider = input.provider as ProxyProvider;
  return proxy;
}

// The settings reader writes 'proxy.<field> is <value>; <fix>'. The gate reader has other forms,
// so only its field stays. The lookup of a script or an account names no field.
function withoutValue(message: string, source: unknown): string {
  const setting = /^(proxy\.[\w.]+) (?:is .*; (.*))?/s.exec(message);
  if (setting) return `${setting[1]} is not valid${setting[2] ? `; ${setting[2]}` : ""}`;
  if (source === "script") return "proxy.scriptId names no saved script; save the script first";
  return "proxy.account names no account of the provider; send the slug of a saved account";
}

export function readRuleProxy(raw: unknown, deps: ProxyInputDeps): StoredProxyInput {
  if (typeof raw === "string") {
    const parsed = parseProxy(raw);
    if (parsed.ok) return proxyInputFromLine(parsed.proxy);
    throw invalidProxy("the proxy line does not parse; send http://user:pass@host:port, socks5://host:port or host:port:user:pass");
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw invalidProxy("proxy is missing; send a proxy line or a proxy object");
  const input = raw as Record<string, unknown>;
  if (!isSourceInput(input)) return readStatic(input);
  try {
    return storedProxyInput(input, deps);
  } catch (error) {
    if (error instanceof HttpError) throw invalidProxy(withoutValue(error.message, input.source), error);
    throw error;
  }
}

// The saved form of each domain, once each, in the order given.
export function readRuleDomains(raw: unknown): string[] {
  if (!Array.isArray(raw) || !raw.every((item) => typeof item === "string")) {
    throw ruleError("invalid_domain", "domains is not a list of domain names; send one string per domain, such as example.com");
  }
  const domains = new Set<string>();
  for (const [index, text] of (raw as string[]).entries()) {
    const result = normalizeRuleDomain(text);
    // result.error repeats the text, which can be a proxy line with its password.
    if (!result.ok) throw ruleError("invalid_domain", `domains[${index}] is not a domain; send a name such as example.com, with no port and no path`);
    domains.add(result.domain);
  }
  if (domains.size < 1 || domains.size > PROXY_RULE_DOMAINS_MAX) {
    throw ruleError("invalid_domain", `a rule holds 1 to ${PROXY_RULE_DOMAINS_MAX} domains, got ${domains.size}`);
  }
  return [...domains];
}

// The failure text of a manual proxy with no host and no port of it.
export function withoutEndpoint(message: string, input: StoredProxyInput): string {
  if ("config" in input) return message;
  return message.replaceAll(` ${input.host}:${input.port}`, "").replaceAll(` ${input.host}`, "");
}

// One entry of PUT /api/profiles/:id/proxy/domain-rules.
export interface DomainRuleItem {
  // "rules[2] (shop.example.com)", for a refusal.
  name: string;
  // null for a new rule.
  id: string | null;
  domains: string[];
  // null keeps the proxy of the saved rule.
  input: StoredProxyInput | null;
}

function inEntry<T>(name: string, read: () => T): T {
  try {
    return read();
  } catch (error) {
    throw ofEntry(name, error);
  }
}

function readItem(raw: unknown, at: string, deps: ProxyInputDeps): DomainRuleItem {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw badRequest(`${at} is not an object; send { id?, domains, proxy? }`);
  const { id, domains: rawDomains, proxy } = raw as Record<string, unknown>;
  if (id !== undefined && (typeof id !== "string" || id === "")) throw badRequest(`${at}.id is not the id of a saved rule; leave it out for a new rule`);
  const domains = inEntry(at, () => readRuleDomains(rawDomains));
  const name = `${at} (${domains.join(", ")})`;
  if (proxy === undefined && id === undefined) throw invalidProxy(`${name} has no id and no proxy; a new rule needs a proxy`);
  return { name, id: id ?? null, domains, input: proxy === undefined ? null : inEntry(name, () => readRuleProxy(proxy, deps)) };
}

export function readDomainRuleList(raw: unknown, deps: ProxyInputDeps): DomainRuleItem[] {
  if (!Array.isArray(raw)) throw badRequest('rules is not a list; send { "rules": [{ id?, domains, proxy? }] }');
  const items = raw.map((item, index) => readItem(item, `rules[${index}]`, deps));
  const firstOf = new Map<string, DomainRuleItem>();
  for (const item of items) {
    const first = item.id === null ? undefined : firstOf.get(item.id);
    if (first) throw badRequest(`${item.name} has the id of ${first.name}; list each rule once`);
    if (item.id !== null) firstOf.set(item.id, item);
  }
  return items;
}
