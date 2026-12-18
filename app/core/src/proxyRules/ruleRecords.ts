// The rules of a profile as a whole: the copy of a clone, the team record, and the delete of
// the profile (tab-and-domain-proxy spec 2.8). A saved rule holds its login, so it goes only
// into a keychain, an encrypted archive or the encrypted team record.

import { isDeepStrictEqual } from "node:util";
import { newProxyRuleId } from "../ids.ts";
import type { StoredProxyInput } from "../proxyStore.ts";
import type { ProxyRuleDeps, RuleLifecycle } from "./ruleLifecycle.ts";
import type { ProxyRuleRecord } from "./ruleStore.ts";

export interface SavedDomainRule {
  id: string;
  domains: string[];
  proxy: StoredProxyInput;
}

export class RuleRecords {
  constructor(
    private readonly deps: Pick<ProxyRuleDeps, "store" | "proxyStore" | "proxyLeases">,
    private readonly lifecycle: Pick<RuleLifecycle, "inOrder" | "reconcile" | "discard" | "dropProxy">,
  ) {}

  async domainRules(profileId: string): Promise<SavedDomainRule[]> {
    const saved: SavedDomainRule[] = [];
    for (const rule of this.deps.store.list(profileId, "domain")) {
      const proxy = await this.deps.proxyStore.storedInput(rule.proxyId);
      if (!proxy) throw new Error(`proxy rule ${rule.id} of profile ${profileId} names proxy ${rule.proxyId}, which has no row`);
      saved.push({ id: rule.id, domains: rule.domains, proxy });
    }
    return saved;
  }

  // Each copy gets its own proxies row and secret. Tab rules stay: a clone has no open tab.
  async copyDomainRules(fromProfile: string, toProfile: string): Promise<void> {
    const copies = (await this.domainRules(fromProfile)).map((rule) => ({ ...rule, id: newProxyRuleId() }));
    await this.replaceDomainRules(toProfile, copies);
  }

  // Makes the domain rules of the profile equal to rules. An unchanged proxy keeps its row and
  // its lease. A running profile takes the change at once.
  async replaceDomainRules(profileId: string, rules: readonly SavedDomainRule[]): Promise<void> {
    await this.lifecycle.inOrder(profileId, async () => {
      const { store, proxyStore } = this.deps;
      const before = new Map(store.list(profileId, "domain").map((rule) => [rule.id, rule]));
      const next: ProxyRuleRecord[] = [];
      const replaced: ProxyRuleRecord[] = [];
      for (const rule of rules) {
        const old = before.get(rule.id);
        const same = old !== undefined && isDeepStrictEqual(await proxyStore.storedInput(old.proxyId), rule.proxy);
        if (old && !same) replaced.push(old);
        const proxyId = old && same ? old.proxyId : await proxyStore.create(rule.proxy);
        next.push({ id: rule.id, profileId, kind: "domain", proxyId, domains: rule.domains });
      }
      const removed = [...before.values()].filter((old) => !rules.some((rule) => rule.id === old.id));
      store.replace(profileId, next, removed.map((rule) => rule.id));
      for (const old of [...removed, ...replaced]) await this.lifecycle.dropProxy(old);
      await this.lifecycle.reconcile(profileId);
    });
  }

  // For a deleted profile. The proxies rows and the secrets have no link to the profile row.
  async removeAll(profileId: string): Promise<void> {
    await this.lifecycle.inOrder(profileId, async () => {
      for (const rule of this.deps.store.list(profileId)) await this.lifecycle.discard(rule);
    });
  }

  // For a profile in the trash, which keeps its rules and loses its leases.
  async forgetLeases(profileId: string): Promise<void> {
    for (const rule of this.deps.store.list(profileId)) await this.deps.proxyLeases.forget(profileId, true, rule.id);
  }
}
