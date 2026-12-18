// The calls of the domain proxy members of Session and FakeSession (tab-and-domain-proxy spec 2.9).

import { field, type ToolArgs } from "./driver.ts";
import { proxyArgument, type ProxyInput } from "./proxy.ts";
import type { ProxyRulesDto, SetDomainProxyResult } from "./types/results.ts";

// The profile-wide proxy tools: PROXY_PROFILE_TOOL_NAMES of contracts/src/mcpProxyTools.ts.
export const PROXY_PROFILE_TOOLS = ["set_domain_proxy", "clear_domain_proxy", "list_proxies"] as const;
// A set takes a lease, runs its exit gate and checks the proxy before it answers.
export const PROXY_SET_WAIT_MS = 120000;

interface ToolRunner {
  _tool(name: string, args: ToolArgs, waitMs?: number): Promise<unknown>;
}

export async function setDomainProxy(driver: ToolRunner, domains: readonly string[], proxy: ProxyInput): Promise<SetDomainProxyResult> {
  const args = { domains: domainList(domains), proxy: proxyArgument(proxy) };
  const result = await driver._tool("set_domain_proxy", args, PROXY_SET_WAIT_MS);
  field(result, "rule", "set_domain_proxy");
  return result as SetDomainProxyResult;
}

export async function clearDomainProxy(driver: ToolRunner, domains: readonly string[]): Promise<string[]> {
  const result = await driver._tool("clear_domain_proxy", { domains: domainList(domains) });
  return field<string[]>(result, "removed", "clear_domain_proxy");
}

export async function listProxies(driver: ToolRunner): Promise<ProxyRulesDto> {
  const result = await driver._tool("list_proxies", {});
  field(result, "domainRules", "list_proxies");
  return result as ProxyRulesDto;
}

function domainList(domains: readonly string[]): string[] {
  if (!Array.isArray(domains)) throw new TypeError("domains is a list of names, not one name");
  if (domains.length === 0) throw new TypeError("domains needs at least one name");
  return [...domains];
}
