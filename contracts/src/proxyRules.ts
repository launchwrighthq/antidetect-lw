// Proxy per tab and per domain (tab-and-domain-proxy spec). A rule names one proxy and the
// domains or the tabs that use it. The order is domain rule, tab rule, profile proxy (D1).
// The engine picks the route from a table of rule ids and local relay ports, so nothing here
// that reaches the engine holds a proxy host or a credential.

import type { TabId, TabInfo } from "./engineIpc.ts";
import { isIpLiteral } from "./proxyRuleDomain.ts";

export const PROXY_RULE_KINDS = ["domain", "tab"] as const;
export type ProxyRuleKind = (typeof PROXY_RULE_KINDS)[number];

// The caps of spec 2.2, for each kind in one profile.
export const PROXY_RULES_MAX = 50;
export const PROXY_RULE_DOMAINS_MAX = 50;
// How long a rule relay holds a first request while its proxy starts at launch (spec 2.7).
export const PROXY_RULE_START_HOLD_MS = 60_000;

// The file of this switch holds a ProxyRouteTable as JSON. The engine reads it before it
// restores a tab (spec 2.4).
export const PROXY_ROUTES_SWITCH = "--antidetect-proxy-routes";
// The session data key of a tab that holds its rule id (spec 2.8).
export const TAB_PROXY_SESSION_KEY = "antidetect.proxy_rule";

export interface ProxyRoute {
  rule: string;
  // The port of the rule's relay on 127.0.0.1, an HTTP proxy with no login.
  port: number;
}

export interface ProxyRouteDomain {
  // A domain from normalizeRuleDomain.
  domain: string;
  rule: string;
}

// A rule id that a domain or a tab names and routes does not list is a missing rule: the
// engine fails its requests (spec 2.7).
export interface ProxyRouteTable {
  routes: ProxyRoute[];
  domains: ProxyRouteDomain[];
}

// Replaces the whole table. The engine then ends each open connection and request whose route
// changed, in every tab, and reloads no page (spec 2.6).
export type SetProxyRoutesParams = ProxyRouteTable;

// rule null clears the tab. reload (default true) reloads the tab with GET after the change.
export interface SetTabProxyParams {
  tab: TabId;
  rule: string | null;
  reload?: boolean;
}

export interface SetTabProxyResult {
  tab: TabInfo;
}

// A click on "Proxy for this tab" in the tab menu of the browser (spec 2.10). activationToken
// is an xdg_activation_v1 token that the engine took for the click on a Wayland desktop.
export interface TabProxyRequest {
  seq: number;
  at: number;
  tab: TabId;
  activationToken?: string;
}

export interface ReadTabProxyRequestsParams {
  since?: number;
  // 0 to 30000. The read answers at the first event above since, or at the deadline.
  waitMs?: number;
}

export interface ReadTabProxyRequestsResult {
  events: TabProxyRequest[];
  cursor: number;
}

// The proxy of a rule as an answer shows it. It never holds a username or a password.
export interface ProxyRuleProxy {
  source: "static" | "provider" | "script";
  // "HTTP host:port" for a static proxy, the provider or the script name with the country else.
  label: string;
  // Static only.
  type?: string;
  host?: string;
  port?: number;
  hasLogin?: boolean;
  // Provider and script only.
  provider?: string;
  account?: string;
  lifetimeMinutes?: number;
  scriptId?: string;
  country?: string | null;
}

// starting: the relay runs and its lease or check is not ready. missing: a tab names a rule
// that the profile no longer holds.
export type ProxyRuleState = "unchecked" | "starting" | "ok" | "failed" | "missing";

export interface ProxyRuleDto {
  id: string;
  kind: ProxyRuleKind;
  // Empty for a tab rule.
  domains: string[];
  // The open tabs that name the rule. Empty for a domain rule and a stopped profile.
  tabs: TabId[];
  // null only for state missing.
  proxy: ProxyRuleProxy | null;
  state: ProxyRuleState;
  // Why the state is failed or missing, with no credential. null else.
  reason: string | null;
  exitIp: string | null;
  exitCountry: string | null;
}

// GET /api/profiles/:id/proxy/rules and list_proxies.
export interface ProxyRulesDto {
  // null for a profile with no proxy and no TOR.
  profile: { label: string; exitIp: string | null; exitCountry: string | null } | null;
  domainRules: ProxyRuleDto[];
  tabRules: ProxyRuleDto[];
}

// timezone_mismatch: the exit does not match the time zone of the profile (D11).
// site_open_in_other_tab: a tab with another route shows the same site (spec 2.6).
export const PROXY_RULE_WARNINGS = ["timezone_mismatch", "site_open_in_other_tab"] as const;
export type ProxyRuleWarning = (typeof PROXY_RULE_WARNINGS)[number];

// The answer of each set. On a stopped profile nothing checks the proxy, so exitIp and
// exitCountry are null and warnings is empty.
export interface SetDomainProxyResult {
  rule: ProxyRuleDto;
  exitIp: string | null;
  exitCountry: string | null;
  warnings: ProxyRuleWarning[];
}

export interface SetTabProxyToolResult extends SetDomainProxyResult {
  tab: TabInfo;
}

export interface ClearTabProxyToolResult {
  tab: TabInfo;
}

export interface ClearDomainProxyToolResult {
  // The domains that left their rules.
  removed: string[];
}

// The codes of spec 2.9 that are new. The tool route and the HTTP routes answer 422 for each.
export const PROXY_RULE_ERROR_CODES = [
  "proxy_unreachable",
  "invalid_proxy",
  "invalid_domain",
  "domain_taken",
  "too_many_rules",
  "engine_lacks_proxy_rules",
] as const;
export type ProxyRuleErrorCode = (typeof PROXY_RULE_ERROR_CODES)[number];

// The lower-case host with no trailing dot and no brackets.
function canonicalHost(host: string): string {
  return host.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
}

// The entry whose domain is the longest match of the host, or null (D3). host comes from a
// parsed URL, so it is in punycode.
export function matchProxyDomain<T extends { domain: string }>(host: string, entries: readonly T[]): T | null {
  const name = canonicalHost(host);
  const literal = isIpLiteral(name);
  let best: T | null = null;
  for (const entry of entries) {
    const hit = name === entry.domain || (!literal && name.endsWith(`.${entry.domain}`));
    if (hit && (best === null || entry.domain.length > best.domain.length)) best = entry;
  }
  return best;
}

// The rule id that takes a request, or null for the profile proxy (D1).
export function routeOf(host: string, tabRule: string | null, domains: readonly ProxyRouteDomain[]): string | null {
  return matchProxyDomain(host, domains)?.rule ?? tabRule;
}
