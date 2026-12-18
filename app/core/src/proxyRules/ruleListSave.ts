// The save of the domain rules of a profile as one list (tab-and-domain-proxy spec 2.6, 2.9).
// Every change of a domain rule goes through here: it checks the list, starts and checks the
// new proxies, sends one route table and saves once, then closes the old relays. A refusal
// changes nothing, and no listed domain is without a rule at any time.

import { PROXY_RULES_MAX } from "@antidetect/contracts";
import { newProxyRuleId } from "../ids.ts";
import type { StoredProxyInput } from "../proxyStore.ts";
import { ofEntry, ruleError, tooManyRules } from "./ruleErrors.ts";
import { withoutEndpoint } from "./ruleInput.ts";
import type { ProxyRuleDeps, RuleLifecycle } from "./ruleLifecycle.ts";
import type { LiveRule } from "./ruleRuntime.ts";
import type { ProxyRuleRecord } from "./ruleStore.ts";
import { routeDomainsOf, type RunningRules } from "./runningRules.ts";

export interface DomainRuleEntry {
  // Names the entry in a refusal. Empty for a call that changes one rule.
  name: string;
  // The saved rule, or null for a new one.
  rule: ProxyRuleRecord | null;
  domains: string[];
  // null keeps the proxy of the rule.
  input: StoredProxyInput | null;
}

interface PlannedRule {
  entry: DomainRuleEntry;
  saved: ProxyRuleRecord;
}

export function keptEntry(rule: ProxyRuleRecord): DomainRuleEntry {
  return { name: "", rule, domains: rule.domains, input: null };
}

function isChanged({ rule, domains, input }: DomainRuleEntry): boolean {
  return rule === null || input !== null || rule.domains.join("\n") !== domains.join("\n");
}

function assertList(profileId: string, entries: readonly DomainRuleEntry[]): void {
  const seen = new Set<string>();
  for (const { name, domains } of entries) {
    const taken = domains.find((domain) => seen.has(domain));
    if (taken !== undefined) throw ofEntry(name, ruleError("domain_taken", `domain ${taken} is in another proxy rule of this profile`));
    for (const domain of domains) seen.add(domain);
  }
  if (entries.length > PROXY_RULES_MAX && entries.some((entry) => entry.rule === null)) throw tooManyRules(profileId, "domain");
}

export class DomainRuleListSave {
  constructor(
    private readonly deps: Pick<ProxyRuleDeps, "store" | "proxyStore" | "proxyLeases">,
    private readonly lifecycle: RuleLifecycle,
  ) {}

  // Makes entries the domain rules of the profile and gives the saved rules in the same order.
  // A saved rule that entries leaves out is removed. The caller holds the queue of the profile,
  // and gives the limit of a call that can start a proxy.
  async save(profileId: string, entries: readonly DomainRuleEntry[], limit?: AbortSignal): Promise<ProxyRuleRecord[]> {
    assertList(profileId, entries);
    const listed = new Set(entries.map((entry) => entry.rule?.id));
    const removed = this.deps.store.list(profileId, "domain").filter((rule) => !listed.has(rule.id));
    const live = this.lifecycle.attached(profileId);
    if (live && entries.some(isChanged)) await this.lifecycle.requireRouting(live);

    const plan: PlannedRule[] = [];
    let started: ReadonlyMap<string, LiveRule> = new Map();
    try {
      for (const entry of entries) plan.push({ entry, saved: await this.recordOf(profileId, entry) });
      if (live) started = await this.startNew(live, plan, limit);
      await this.commit(profileId, live, plan, started, removed);
    } catch (error) {
      for (const { entry, saved } of plan) if (entry.input) await this.deps.proxyStore.removeUnshared(saved.proxyId, "");
      throw error;
    }
    if (live) await this.swapRelays(live, plan, started);
    for (const { entry, saved } of plan) {
      if (entry.rule === null || entry.input === null) continue;
      if (started.has(saved.id)) await this.deps.proxyStore.removeUnshared(entry.rule.proxyId, "");
      else await this.lifecycle.dropProxy(entry.rule);
    }
    for (const rule of removed) {
      await live?.close(rule.id);
      await this.lifecycle.dropProxy(rule);
    }
    return plan.map(({ saved }) => saved);
  }

  private async recordOf(profileId: string, { rule, domains, input }: DomainRuleEntry): Promise<ProxyRuleRecord> {
    const proxyId = input ? await this.deps.proxyStore.create(input) : rule!.proxyId;
    return { id: rule?.id ?? newProxyRuleId(), profileId, kind: "domain", proxyId, domains };
  }

  // The relays of the new proxies by rule id. A changed rule starts under a spare id, so the
  // old lease stays until the swap.
  private async startNew(
    live: RunningRules,
    plan: readonly PlannedRule[],
    limit: AbortSignal | undefined,
  ): Promise<ReadonlyMap<string, LiveRule>> {
    const fresh = plan.filter(({ entry }) => entry.input !== null);
    const rules = await this.lifecycle.startRules(
      live,
      fresh.map(({ entry, saved }) => ({ ruleId: entry.rule ? newProxyRuleId() : saved.id, proxyId: saved.proxyId })),
      limit,
      (index, error) => {
        const { name, input } = fresh[index]!.entry;
        return ofEntry(name, error, (message) => withoutEndpoint(message, input!));
      },
    );
    return new Map(fresh.map(({ saved }, index) => [saved.id, rules[index]!]));
  }

  private async commit(
    profileId: string,
    live: RunningRules | undefined,
    plan: readonly PlannedRule[],
    started: ReadonlyMap<string, LiveRule>,
    removed: readonly ProxyRuleRecord[],
  ): Promise<void> {
    const gone = removed.map((rule) => rule.id);
    const changed = plan.filter(({ entry }) => isChanged(entry)).map(({ saved }) => saved);
    try {
      await live?.send(routeDomainsOf(plan.map(({ saved }) => saved)), { put: started, drop: new Set(gone) });
      this.deps.store.replace(profileId, changed, gone);
    } catch (error) {
      if (live) await this.lifecycle.undoTable(live, [...started.values()]);
      throw error;
    }
  }

  // The old relay closes first, which stops its lease, and then the new lease takes the rule id.
  private async swapRelays(live: RunningRules, plan: readonly PlannedRule[], started: ReadonlyMap<string, LiveRule>): Promise<void> {
    for (const { saved } of plan) {
      const next = started.get(saved.id);
      if (!next) continue;
      await live.close(saved.id);
      await live.take(saved.id, next);
      if (next.ruleId !== saved.id) await this.deps.proxyLeases.adopt(live.profileId, next.ruleId, saved.id);
      next.ruleId = saved.id;
    }
  }
}
