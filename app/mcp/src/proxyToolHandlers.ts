// The proxy tools of tab-and-domain-proxy spec 2.9, and new_tab with a proxy. The
// core implements the port over the functions of the proxy rule routes, and its
// error codes go to the agent as they are. The proxy argument can hold a login,
// so an argument error here names the field and never its value.

import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import {
  PROXY_RULE_DOMAINS_MAX,
  type ClearDomainProxyToolResult,
  type ClearTabProxyToolResult,
  type PROXY_PROFILE_TOOL_NAMES,
  type ProxyRulesDto,
  type ProxyToolName,
  type SetDomainProxyResult,
  type SetTabProxyToolResult,
  type TabId,
  type TabInfo,
} from "@antidetect/contracts";
import { compact, optionalBoolean, optionalString, type ToolArgs } from "./toolArgs.ts";
import { jsonResult, ToolError } from "./toolResults.ts";

// proxy is the raw tool argument, a proxy line or an object. The core validates
// it and throws invalid_proxy. The dispatcher holds the lane of the tab during
// setTabProxy and clearTabProxy, and the profile lane during newTab, so the port
// never takes these lanes itself.
export interface ProxyRulePort {
  setTabProxy(profileId: string, tab: TabId, proxy: unknown): Promise<SetTabProxyToolResult>;
  clearTabProxy(profileId: string, tab: TabId): Promise<ClearTabProxyToolResult>;
  setDomainProxy(profileId: string, domains: string[], proxy: unknown): Promise<SetDomainProxyResult>;
  clearDomainProxy(profileId: string, domains: string[]): Promise<ClearDomainProxyToolResult>;
  list(profileId: string): Promise<ProxyRulesDto>;
  newTab(profileId: string, params: { url?: string; window?: boolean }, proxy: unknown): Promise<{ tab: TabInfo }>;
}

export type ProxyProfileToolName = (typeof PROXY_PROFILE_TOOL_NAMES)[number];
export type ProxyTabToolName = Exclude<ProxyToolName, ProxyProfileToolName>;

export type ProxyProfileToolHandler = (port: ProxyRulePort, profileId: string, args: ToolArgs) => Promise<CallToolResult>;
export type ProxyTabToolHandler = (port: ProxyRulePort, profileId: string, tab: TabId, args: ToolArgs) => Promise<CallToolResult>;

function proxyArgument(args: ToolArgs): unknown {
  const proxy = args["proxy"];
  const isObject = typeof proxy === "object" && proxy !== null && !Array.isArray(proxy);
  if (typeof proxy !== "string" && !isObject) {
    throw new ToolError("invalid_argument", "proxy must be a proxy line or an object");
  }
  return proxy;
}

function domainsArgument(args: ToolArgs): string[] {
  const domains = args["domains"];
  const isList = Array.isArray(domains) && domains.every((domain) => typeof domain === "string");
  if (!isList || domains.length < 1 || domains.length > PROXY_RULE_DOMAINS_MAX) {
    throw new ToolError("invalid_argument", `domains must be an array of 1 to ${PROXY_RULE_DOMAINS_MAX} strings`);
  }
  return domains;
}

export const proxyTabToolHandlers: Readonly<Record<ProxyTabToolName, ProxyTabToolHandler>> = {
  set_tab_proxy: async (port, profileId, tab, args) => jsonResult(await port.setTabProxy(profileId, tab, proxyArgument(args))),
  clear_tab_proxy: async (port, profileId, tab) => jsonResult(await port.clearTabProxy(profileId, tab)),
};

export const proxyProfileToolHandlers: Readonly<Record<ProxyProfileToolName, ProxyProfileToolHandler>> = {
  set_domain_proxy: async (port, profileId, args) => {
    const domains = domainsArgument(args);
    return jsonResult(await port.setDomainProxy(profileId, domains, proxyArgument(args)));
  },
  clear_domain_proxy: async (port, profileId, args) => jsonResult(await port.clearDomainProxy(profileId, domainsArgument(args))),
  list_proxies: async (port, profileId) => jsonResult(await port.list(profileId)),
};

export const newTabWithProxy: ProxyProfileToolHandler = async (port, profileId, args) => {
  const proxy = proxyArgument(args);
  const params = compact({ url: optionalString(args, "url"), window: optionalBoolean(args, "window") });
  return jsonResult(await port.newTab(profileId, params, proxy));
};
