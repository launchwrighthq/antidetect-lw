// The proxy of a tab or domain rule while a person edits it (tab-and-domain-proxy spec 2.10). It
// has the two proxy fields of the editor draft, so one form edits a profile proxy and a rule
// proxy. The answer of the core holds no login, so a draft from it starts with an empty one.

import type { LeaseProvider, ProfileProxyInput, ProxyInput, ProxyRuleProxy, ProxyType } from "../api/types.ts";
import { countryName } from "./countries.ts";
import { ACCOUNT_PROVIDER_LABELS, DEFAULT_ACCOUNT } from "./proxyAccounts.ts";
import { DEFAULT_PROXY, proxyProblem } from "./proxyDraft.ts";
import {
  DEFAULT_LIFETIME_MINUTES,
  emptySourceDraft,
  sourceForSave,
  sourceProblem,
  type ProxySourceDraft,
} from "./proxySourceDraft.ts";

export interface ProxyChoice {
  // The manual proxy. It counts only when proxySource.source is "static".
  proxy: ProxyInput | null;
  proxySource: ProxySourceDraft;
}

export function emptyChoice(): ProxyChoice {
  return { proxy: DEFAULT_PROXY, proxySource: emptySourceDraft() };
}

export function choiceFromRule(rule: ProxyRuleProxy | null): ProxyChoice {
  const empty = emptyChoice();
  if (rule === null) return empty;
  if (rule.source === "static") {
    const { type = DEFAULT_PROXY.type, host = "", port = DEFAULT_PROXY.port } = rule;
    return { ...empty, proxy: { type: type as ProxyType, host, port } };
  }
  return {
    ...empty,
    proxySource: {
      ...empty.proxySource,
      source: rule.source,
      provider: (rule.provider ?? empty.proxySource.provider) as LeaseProvider,
      account: rule.account ?? DEFAULT_ACCOUNT,
      country: rule.country ?? "",
      lifetimeMinutes: String(rule.lifetimeMinutes ?? DEFAULT_LIFETIME_MINUTES),
      scriptId: rule.scriptId ?? "",
    },
  };
}

// The first reason the proxy cannot be saved, or null when it can.
export function choiceProblem(choice: ProxyChoice): string | null {
  return choice.proxySource.source === "static" ? proxyProblem(choice.proxy ?? DEFAULT_PROXY) : sourceProblem(choice.proxySource);
}

export function choiceForSave(choice: ProxyChoice): ProfileProxyInput {
  const body = sourceForSave(choice.proxySource, choice.proxy);
  if (body === null) throw new Error("A proxy rule needs a proxy, and this draft has none.");
  return body;
}

// The label of a proxy that the core has not saved yet, in the form of ProxyRuleProxy.label.
export function choiceLabel({ proxy, proxySource }: ProxyChoice): string {
  if (proxySource.source === "static") return proxy === null ? "" : `${proxy.type} ${proxy.host.trim()}:${proxy.port}`;
  const name = proxySource.source === "provider" ? ACCOUNT_PROVIDER_LABELS[proxySource.provider] : "Script";
  return proxySource.country === "" ? name : `${name}, ${countryName(proxySource.country)}`;
}

// What a change of a saved proxy must set again, because the answer of the core leaves it out.
export function unreadSettings(rule: ProxyRuleProxy | null): string | null {
  if (rule === null) return null;
  if (rule.source !== "static") return "The new proxy starts with no reputation gate and no parameters. Set them again.";
  return rule.hasLogin ? "Type the login again. The app never reads a saved login back." : null;
}
