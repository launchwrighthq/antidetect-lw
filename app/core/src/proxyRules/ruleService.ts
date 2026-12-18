// The proxy rules of every profile (tab-and-domain-proxy spec 2.2 to 2.8). A set on a running
// profile starts and checks the new relay, sends the table, then closes the old relay, so a
// proxy that does not answer changes nothing. On a stopped profile a domain rule is only saved.
// The changes of one profile run one after the other. ruleListSave.ts saves the domain rules,
// and ruleLifecycle.ts holds the launch side.

import {
  PROXY_RULES_MAX,
  routeOf,
  type ProxyConfig,
  type ProxyRuleDto,
  type ProxyRuleKind,
  type ProxyRulesDto,
  type ProxyRuleWarning,
  type SetDomainProxyResult,
  type SetTabProxyToolResult,
  type TabId,
  type TabInfo,
  type TabKind,
} from "@antidetect/contracts";
import { untilAborted } from "@antidetect/proxy";
import { HttpError, unprocessable } from "../errors.ts";
import { newProxyRuleId } from "../ids.ts";
import type { ProxyRecord, StoredProxyInput } from "../proxyStore.ts";
import { messageOf, noSuchRule, noSuchTab, ruleError, tooManyRules } from "./ruleErrors.ts";
import { readDomainRuleList, readRuleDomains, readRuleProxy } from "./ruleInput.ts";
import type { ProxyRuleDeps, RuleLifecycle } from "./ruleLifecycle.ts";
import { DomainRuleListSave, keptEntry, type DomainRuleEntry } from "./ruleListSave.ts";
import { ruleStateOf, untilUnreachable, type LiveRule } from "./ruleRuntime.ts";
import type { RunningRules } from "./runningRules.ts";
import type { ProxyRuleRecord } from "./ruleStore.ts";
import { missingRuleDto, proxyLabelOf, ruleDtoOf, type RuleStateView } from "./ruleView.ts";
import { openOnOtherRoute, pageHostOf, siteOf } from "./ruleWarnings.ts";

export interface DomainRuleChange {
  domains?: unknown;
  // Absent keeps the stored proxy with its login.
  proxy?: unknown;
}

export interface NewTabRequest {
  url?: string;
  window?: boolean;
}

// The tabs of a normal or popup window. An engine from before the kinds gives none.
const PAGE_TAB_KINDS: readonly TabKind[] = ["tab", "extension_page"];

function sameDomains(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((domain) => b.includes(domain));
}

export class ProxyRuleService {
  private readonly domainRules: DomainRuleListSave;

  constructor(
    private readonly deps: ProxyRuleDeps,
    private readonly lifecycle: RuleLifecycle,
  ) {
    this.domainRules = new DomainRuleListSave(deps, lifecycle);
  }

  // A call with the domains of a rule replaces its proxy.
  async setDomainRule(profileId: string, domains: unknown, proxy: unknown): Promise<SetDomainProxyResult> {
    const names = readRuleDomains(domains);
    const input = readRuleProxy(proxy, this.deps);
    return this.lifecycle.inOrderInTime(profileId, async (limit) => {
      const rules = this.deps.store.list(profileId, "domain");
      const same = rules.find((rule) => sameDomains(rule.domains, names)) ?? null;
      return this.saveOne(profileId, rules, { name: "", rule: same, domains: names, input }, limit);
    });
  }

  // Replaces the whole list in one step. The results are in the order of the list.
  async setDomainRules(profileId: string, list: unknown): Promise<{ results: SetDomainProxyResult[] }> {
    const items = readDomainRuleList(list, this.deps);
    return this.lifecycle.inOrderInTime(profileId, async (limit) => {
      const saved = new Map(this.deps.store.list(profileId, "domain").map((rule) => [rule.id, rule]));
      const entries = items.map(({ name, id, domains, input }) => {
        const rule = id === null ? null : saved.get(id);
        if (rule === undefined) throw new HttpError(404, `${name} names a proxy rule that the profile does not hold`, { code: "no_such_rule" });
        return { name, rule, domains, input };
      });
      return { results: await this.domainResults(profileId, await this.domainRules.save(profileId, entries, limit)) };
    });
  }

  async changeDomainRule(profileId: string, ruleId: string, change: DomainRuleChange): Promise<SetDomainProxyResult> {
    const names = change.domains === undefined ? null : readRuleDomains(change.domains);
    const input = change.proxy === undefined ? null : readRuleProxy(change.proxy, this.deps);
    return this.lifecycle.inOrderInTime(profileId, async (limit) => {
      const rule = this.requireRule(profileId, ruleId, "domain");
      return this.saveOne(profileId, this.deps.store.list(profileId, "domain"), { name: "", rule, domains: names ?? rule.domains, input }, limit);
    });
  }

  async removeDomainRule(profileId: string, ruleId: string): Promise<void> {
    await this.lifecycle.inOrder(profileId, async () => {
      this.requireRule(profileId, ruleId, "domain");
      const kept = this.deps.store.list(profileId, "domain").filter((rule) => rule.id !== ruleId);
      await this.domainRules.save(profileId, kept.map(keptEntry));
    });
  }

  // Takes the domains out of their rules. A rule with no domain left goes.
  async clearDomains(profileId: string, domains: unknown): Promise<{ removed: string[] }> {
    const names = readRuleDomains(domains);
    return this.lifecycle.inOrder(profileId, async () => {
      const rules = this.deps.store.list(profileId, "domain");
      const removed = names.filter((name) => rules.some((rule) => rule.domains.includes(name)));
      if (removed.length === 0) return { removed };
      const entries = rules.map((rule) => ({ ...keptEntry(rule), domains: rule.domains.filter((domain) => !removed.includes(domain)) }));
      await this.domainRules.save(profileId, entries.filter((entry) => entry.domains.length > 0));
      return { removed };
    });
  }

  // Each set gives the tab a rule of its own, so a tab that shared the rule of its opener
  // leaves the others on it (spec 2.3).
  async setTab(profileId: string, tab: TabId, proxy: unknown): Promise<SetTabProxyToolResult> {
    const input = readRuleProxy(proxy, this.deps);
    return this.lifecycle.inOrderInTime(profileId, async (limit) => {
      const live = this.lifecycle.requireAttached(profileId);
      await this.lifecycle.requireRouting(live);
      const tabs = await live.tabs();
      const target = this.requirePageTab(profileId, tabs, tab);
      const old = target.proxyRule;
      const replaces = old !== undefined && !tabs.some((other) => other.id !== tab && other.proxyRule === old);
      await this.makeRoomForTabRule(live, replaces ? old : undefined);
      const started = await this.startTabRule(live, input, limit, (rule) => live.call((automation) => automation.setTabProxy({ tab, rule })));
      if (old !== undefined) await this.lifecycle.dropUnnamedTabRules(live, new Set([old]));
      // The reload can leave the tab with no URL for a moment.
      return this.tabResult(live, started.rule, { ...started.tab, url: started.tab.url || target.url });
    });
  }

  async newTab(profileId: string, request: NewTabRequest, proxy: unknown): Promise<{ tab: TabInfo }> {
    const input = readRuleProxy(proxy, this.deps);
    return this.lifecycle.inOrderInTime(profileId, async (limit) => {
      const live = this.lifecycle.requireAttached(profileId);
      await this.lifecycle.requireRouting(live);
      await this.makeRoomForTabRule(live, undefined);
      const { tab } = await this.startTabRule(live, input, limit, (proxyRule) =>
        live.call((automation) => automation.newTab({ ...request, proxyRule })),
      );
      return { tab: this.labelled(profileId, tab) };
    });
  }

  // A tab with no proxy stays as it is. A tab that names a missing rule is repaired.
  async clearTab(profileId: string, tab: TabId): Promise<{ tab: TabInfo }> {
    return this.lifecycle.inOrder(profileId, async () => {
      const live = this.lifecycle.requireAttached(profileId);
      const target = this.requirePageTab(profileId, await live.tabs(), tab);
      if (target.proxyRule === undefined) return { tab: target };
      const cleared = await live.call((automation) => automation.setTabProxy({ tab, rule: null }));
      await this.lifecycle.dropUnnamedTabRules(live, new Set([target.proxyRule]));
      return { tab: cleared };
    });
  }

  // profile is the part that the profile proxy gives. A tab rule whose tabs are all closed is
  // left out of a running profile.
  async list(profileId: string, profile: ProxyRulesDto["profile"]): Promise<ProxyRulesDto> {
    const tabs = await this.openTabs(profileId);
    const rules = this.deps.store.list(profileId);
    const tabRules = rules
      .filter((rule) => rule.kind === "tab")
      .map((rule) => this.dtoOf(rule, tabs ?? []))
      .filter((dto) => tabs === null || dto.tabs.length > 0);
    const known = new Set(rules.map((rule) => rule.id));
    const missing = new Set((tabs ?? []).flatMap((tab) => (tab.proxyRule !== undefined && !known.has(tab.proxyRule) ? [tab.proxyRule] : [])));
    for (const id of missing) tabRules.push(missingRuleDto(id, this.tabsNaming(id, tabs ?? [])));
    return { profile, domainRules: rules.filter((rule) => rule.kind === "domain").map((rule) => this.dtoOf(rule, [])), tabRules };
  }

  // Checks the proxy in use again. An exit that does not answer in
  // time is the state failed, not an error.
  async check(profileId: string, ruleId: string): Promise<ProxyRuleDto> {
    const rule = this.requireRule(profileId, ruleId);
    const live = this.lifecycle.runningRules(profileId);
    const running = this.liveRuleOf(rule);
    return this.lifecycle.inTime(async (limit) => {
      if (!live || !running) return this.dtoOf(rule, [], await this.checkStopped(rule, limit));
      await this.deps.runtime.check(running, live.timezone, limit);
      return this.dtoWithTabs(rule, live);
    });
  }

  // A renew that runs out of time leaves the lease of before in force.
  async renew(profileId: string, ruleId: string): Promise<ProxyRuleDto> {
    return this.lifecycle.inOrderInTime(profileId, async (limit) => {
      const rule = this.requireRule(profileId, ruleId);
      if (this.deps.proxyLeases.setting(rule.proxyId) === null) {
        throw unprocessable(`rule ${ruleId} has a manual proxy, which holds no lease to renew`, { code: "no_lease" });
      }
      const live = this.lifecycle.runningRules(profileId);
      const running = this.liveRuleOf(rule);
      // The first lease of a launch can still start.
      if (running?.manager === null) await untilUnreachable(running.connecting, limit);
      if (live && running?.manager === null) {
        await this.deps.runtime.connect(profileId, running, live.timezone, limit);
      } else {
        const renewal = this.renewLease(rule, limit);
        await (running ? untilUnreachable(renewal, running.closing.signal) : renewal);
        if (running) Object.assign(running, { state: "ok", reason: null });
      }
      return live ? this.dtoWithTabs(rule, live) : this.dtoOf(rule, []);
    });
  }

  // The fixed upstream of the rule that carries the page of the tab (D13). null for a rule
  // with a lease. undefined with no such rule, when the page uses the launch proxy.
  async routedUpstream(profileId: string, tab: TabId): Promise<ProxyConfig | null | undefined> {
    const live = this.lifecycle.attached(profileId);
    if (!live || live.rules.size === 0) return undefined;
    const page = (await live.tabs()).find((open) => open.id === tab);
    if (!page) return undefined;
    const ruleId = routeOf(pageHostOf(page.url) ?? "", page.proxyRule ?? null, live.domains);
    return ruleId === null ? undefined : (live.rules.get(ruleId)?.upstream ?? null);
  }

  // The proxy of the profile's record, as list_proxies shows it.
  profileLabel(record: ProxyRecord): string {
    return proxyLabelOf(record, this.scriptName);
  }

  // The label of the rule of a tab, for TabInfo.proxy. A missing rule has none.
  labelled(profileId: string, tab: TabInfo): TabInfo {
    const rule = tab.proxyRule === undefined ? null : this.deps.store.get(profileId, tab.proxyRule);
    const record = rule ? this.deps.proxyStore.record(rule.proxyId) : null;
    return record ? { ...tab, proxy: proxyLabelOf(record, this.scriptName) } : tab;
  }

  // null for a stopped profile, and for an engine with no automation endpoint.
  private async openTabs(profileId: string): Promise<TabInfo[] | null> {
    const live = this.lifecycle.attached(profileId);
    if (!live) return null;
    try {
      return await live.tabs();
    } catch (error) {
      if ((error as { code?: unknown }).code === "engine_lacks_proxy_rules") return null;
      throw error;
    }
  }

  private async renewLease(rule: ProxyRuleRecord, limit: AbortSignal): Promise<void> {
    try {
      await this.deps.proxyLeases.renew(rule.profileId, rule.proxyId, null, rule.id, limit);
    } catch (error) {
      if ((error as { statusCode?: unknown }).statusCode === 422) throw unprocessable(messageOf(error), { code: "no_lease", cause: error });
      throw ruleError("proxy_unreachable", messageOf(error), error);
    }
  }

  private async checkStopped(rule: ProxyRuleRecord, limit: AbortSignal): Promise<RuleStateView> {
    const { proxyLeases, proxyStore, checker } = this.deps;
    const leased = proxyLeases.setting(rule.proxyId) !== null;
    const config = leased ? await proxyLeases.leaseConfig(rule.profileId, rule.id) : await proxyStore.toProxyConfig(rule.proxyId);
    if (!config) throw unprocessable(`rule ${rule.id} holds no lease to check; renew it first`, { code: "no_lease" });
    const result = await untilAborted(checker.check(config, undefined, limit), limit).catch((error: unknown) => {
      if (limit.aborted) return null;
      throw error;
    });
    if (result === null) return { state: "failed", reason: messageOf(limit.reason) };
    if (!result.reachable) return { state: "failed", reason: result.error ?? "the check reached no exit" };
    const at = new Date().toISOString();
    proxyStore.recordCheck(rule.proxyId, result.exitIp ?? null, result.country ?? null, result.latencyMs ?? null, at, result.intel ?? null);
    return { state: "ok", reason: null };
  }

  // Saves the list with one entry changed or added.
  private async saveOne(profileId: string, rules: readonly ProxyRuleRecord[], entry: DomainRuleEntry, limit: AbortSignal): Promise<SetDomainProxyResult> {
    const entries = rules.map((rule) => (rule.id === entry.rule?.id ? entry : keptEntry(rule)));
    if (entry.rule === null) entries.push(entry);
    const saved = await this.domainRules.save(profileId, entries, limit);
    return (await this.domainResults(profileId, [saved[entries.indexOf(entry)]!]))[0]!;
  }

  // The rules are saved by now, so an engine that just closed gives the answer of a stopped profile.
  private async domainResults(profileId: string, rules: readonly ProxyRuleRecord[]): Promise<SetDomainProxyResult[]> {
    const live = this.lifecycle.attached(profileId);
    const tabs = await live?.tabs().catch((error: unknown) => {
      if (live.open) throw error;
      return undefined;
    });
    return rules.map((rule) => {
      if (!live || !tabs) return { rule: this.dtoOf(rule, []), exitIp: null, exitCountry: null, warnings: [] };
      return this.setResult(live, rule, openOnOtherRoute(new Set(rule.domains.map(siteOf)), rule.id, tabs, live.domains), tabs);
    });
  }

  // Starts a rule for one tab and gives it to the tab with use. A failure leaves no relay,
  // row or secret behind.
  private async startTabRule(
    live: RunningRules,
    input: StoredProxyInput,
    limit: AbortSignal,
    use: (ruleId: string) => Promise<TabInfo>,
  ): Promise<{ rule: ProxyRuleRecord; tab: TabInfo }> {
    const proxyId = await this.deps.proxyStore.create(input);
    const rule: ProxyRuleRecord = { id: newProxyRuleId(), profileId: live.profileId, kind: "tab", proxyId, domains: [] };
    let started: LiveRule[] = [];
    try {
      started = await this.lifecycle.startRules(live, [{ ruleId: rule.id, proxyId }], limit);
      const [relay] = started;
      await live.send(live.domains, { put: new Map([[rule.id, relay!]]) });
      // Saved before the tab names it, so a core that stops here leaves no tab with a missing rule.
      this.deps.store.save(rule);
      const tab = await use(rule.id);
      await live.take(rule.id, relay!);
      return { rule, tab };
    } catch (error) {
      this.deps.store.remove(live.profileId, rule.id);
      if (started.length > 0) await this.lifecycle.undoTable(live, started);
      await this.deps.proxyStore.removeUnshared(proxyId, "");
      throw error;
    }
  }

  private async makeRoomForTabRule(live: RunningRules, replaced: string | undefined): Promise<void> {
    const used = () => this.deps.store.list(live.profileId, "tab").filter((rule) => rule.id !== replaced).length;
    if (used() < PROXY_RULES_MAX) return;
    await this.lifecycle.dropUnnamedTabRules(live);
    if (used() >= PROXY_RULES_MAX) throw tooManyRules(live.profileId, "tab");
  }

  private requirePageTab(profileId: string, tabs: readonly TabInfo[], tab: TabId): TabInfo {
    const target = tabs.find((candidate) => candidate.id === tab);
    if (!target) throw noSuchTab(profileId, tab);
    if (!PAGE_TAB_KINDS.includes(target.kind ?? "tab")) {
      throw unprocessable(`tab ${tab} is a toolbar popup, a side panel or an extension window, which takes no proxy`, { code: "not_normal_window" });
    }
    return target;
  }

  private requireRule(profileId: string, ruleId: string, kind?: ProxyRuleKind): ProxyRuleRecord {
    const rule = this.deps.store.get(profileId, ruleId);
    if (!rule || (kind !== undefined && rule.kind !== kind)) throw noSuchRule(profileId, ruleId);
    return rule;
  }

  private async tabResult(live: RunningRules, rule: ProxyRuleRecord, tab: TabInfo): Promise<SetTabProxyToolResult> {
    const tabs = await live.tabs();
    const others = tabs.filter((open) => open.id !== tab.id);
    const host = pageHostOf(tab.url);
    // A domain rule can carry the page, so the route of the tab is not always its new rule.
    const elsewhere =
      host !== null && openOnOtherRoute(new Set([siteOf(host)]), routeOf(host, rule.id, live.domains), others, live.domains);
    const result = this.setResult(live, rule, elsewhere, tabs);
    return { tab: this.labelled(live.profileId, tab), ...result };
  }

  private setResult(live: RunningRules, rule: ProxyRuleRecord, elsewhere: boolean, tabs: TabInfo[]): SetDomainProxyResult {
    const dto = this.dtoOf(rule, rule.kind === "tab" ? tabs : []);
    const exitTimezone = live.rules.get(rule.id)?.exitTimezone ?? null;
    const warnings: ProxyRuleWarning[] = [];
    if (exitTimezone !== null && live.timezone !== null && exitTimezone !== live.timezone) warnings.push("timezone_mismatch");
    if (elsewhere) warnings.push("site_open_in_other_tab");
    return { rule: dto, exitIp: dto.exitIp, exitCountry: dto.exitCountry, warnings };
  }

  private async dtoWithTabs(rule: ProxyRuleRecord, live: RunningRules): Promise<ProxyRuleDto> {
    return this.dtoOf(rule, live.automation && rule.kind === "tab" ? await live.tabs() : []);
  }

  private dtoOf(rule: ProxyRuleRecord, tabs: readonly TabInfo[], view: RuleStateView = this.viewOf(rule)): ProxyRuleDto {
    const record = this.deps.proxyStore.record(rule.proxyId);
    if (!record) throw new Error(`proxy rule ${rule.id} of profile ${rule.profileId} names proxy ${rule.proxyId}, which has no row`);
    return ruleDtoOf(rule, record, view, this.tabsNaming(rule.id, tabs), this.scriptName);
  }

  private readonly scriptName = (id: string): string | null =>
    this.deps.proxyScripts.exists(id) ? this.deps.proxyScripts.get(id).name : null;

  private tabsNaming(ruleId: string, tabs: readonly TabInfo[]): TabId[] {
    return tabs.filter((tab) => tab.proxyRule === ruleId).map((tab) => tab.id);
  }

  // The relay of the proxy that the rule has now. A change during a launch leaves the old one.
  private liveRuleOf(rule: ProxyRuleRecord): LiveRule | undefined {
    const running = this.lifecycle.runningRules(rule.profileId)?.rules.get(rule.id);
    return running?.proxyId === rule.proxyId ? running : undefined;
  }

  private viewOf(rule: ProxyRuleRecord): RuleStateView {
    const { proxyLeases, proxyStore } = this.deps;
    const lastMessage = () => proxyLeases.lastMessage(rule.profileId, rule.id);
    const running = this.liveRuleOf(rule);
    if (running) return ruleStateOf(running, lastMessage);
    if (proxyLeases.setting(rule.proxyId) === null) {
      return { state: proxyStore.state(rule.proxyId) === "ok" ? "ok" : "unchecked", reason: null };
    }
    const lease = proxyLeases.state(rule.profileId, rule.id);
    if (lease === "fail") return { state: "failed", reason: lastMessage() ?? "every lease attempt failed" };
    return { state: lease === "unchecked" ? "unchecked" : "ok", reason: null };
  }
}
