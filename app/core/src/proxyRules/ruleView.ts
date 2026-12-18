// What an answer shows of a proxy and of a rule (tab-and-domain-proxy spec 2.9). It is built
// field by field from the record, so a username never reaches an answer.

import { proxyEndpointLabel, type ProxyRuleDto, type ProxyRuleProxy, type ProxyRuleState, type TabId } from "@antidetect/contracts";
import type { ProxyRecord } from "../proxyStore.ts";
import type { ProxyRuleRecord } from "./ruleStore.ts";

const PROVIDER_NAMES: Record<string, string> = { iproyal: "IPRoyal", webshare: "Webshare" };

export interface RuleStateView {
  state: ProxyRuleState;
  reason: string | null;
}

function sourceLabel(record: ProxyRecord, scriptName: (id: string) => string | null): string {
  const config = record.sourceConfig;
  const name =
    record.source === "provider"
      ? (PROVIDER_NAMES[config?.provider ?? ""] ?? "Provider")
      : ((config?.scriptId ? scriptName(config.scriptId) : null) ?? "Proxy script");
  return config?.country ? `${name} ${config.country}` : name;
}

// "HTTP host:port", or the provider or script name with the country.
export function proxyLabelOf(record: ProxyRecord, scriptName: (id: string) => string | null): string {
  return record.source === "static" ? proxyEndpointLabel(record) : sourceLabel(record, scriptName);
}

export function ruleProxyOf(record: ProxyRecord, scriptName: (id: string) => string | null): ProxyRuleProxy {
  const label = proxyLabelOf(record, scriptName);
  if (record.source === "static") {
    const { type, host, port } = record;
    return { source: "static", label, type, host, port, hasLogin: record.username !== null || record.credentialSet };
  }
  const config = record.sourceConfig;
  return {
    source: record.source,
    label,
    country: config?.country ?? null,
    ...(config?.provider === undefined ? {} : { provider: config.provider }),
    ...(config?.account === undefined ? {} : { account: config.account }),
    ...(config?.lifetimeMinutes === undefined ? {} : { lifetimeMinutes: config.lifetimeMinutes }),
    ...(config?.scriptId === undefined ? {} : { scriptId: config.scriptId }),
  };
}

export function ruleDtoOf(
  rule: ProxyRuleRecord,
  record: ProxyRecord,
  view: RuleStateView,
  tabs: TabId[],
  scriptName: (id: string) => string | null,
): ProxyRuleDto {
  return {
    id: rule.id,
    kind: rule.kind,
    domains: [...rule.domains],
    tabs,
    proxy: ruleProxyOf(record, scriptName),
    state: view.state,
    reason: view.reason,
    exitIp: record.lastExitIp,
    exitCountry: record.lastExitCountry,
  };
}

// A tab names a rule that the profile does not hold, so the engine fails its requests (spec 2.7).
export function missingRuleDto(id: string, tabs: TabId[]): ProxyRuleDto {
  return {
    id,
    kind: "tab",
    domains: [],
    tabs,
    proxy: null,
    state: "missing",
    reason: "the profile no longer holds the proxy of this tab; set a proxy for the tab or clear it",
    exitIp: null,
    exitCountry: null,
  };
}
