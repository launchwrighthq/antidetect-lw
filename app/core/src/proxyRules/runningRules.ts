// The proxy rules of one running profile (tab-and-domain-proxy spec 2.4): a relay per rule and
// the route table that the engine holds. The relays and the browser are children of this
// process, so this state stays in process memory (instance-agnostic). The rules themselves are
// in the database.

import { mkdir, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { ProxyRouteDomain, ProxyRouteTable, TabInfo } from "@antidetect/contracts";
import type { AutomationClient } from "@antidetect/engine-host";
import type { InstalledEngine } from "../engineStore.ts";
import { lacksEngineMethod } from "../extensionEngineGate.ts";
import { engineLacksRules, notLaunched } from "./ruleErrors.ts";
import type { LiveRule, RuleRuntime } from "./ruleRuntime.ts";
import type { ProxyRuleRecord } from "./ruleStore.ts";

export const PROXY_ROUTES_FILE = "proxy-routes.json";

export type RuleAutomation = Pick<AutomationClient, "listTabs" | "newTab" | "setProxyRoutes" | "setTabProxy">;

export function routeDomainsOf(rules: readonly ProxyRuleRecord[]): ProxyRouteDomain[] {
  return rules.flatMap((rule) => rule.domains.map((domain) => ({ domain, rule: rule.id })));
}

// Writes the table for the start of the engine. With no rule the file of a core that died
// during a session goes, and the launch passes no switch.
export async function writeRoutesFile(userDataDir: string, table: ProxyRouteTable | null): Promise<string | null> {
  const path = resolve(join(userDataDir, PROXY_ROUTES_FILE));
  // The mode applies to a new file only.
  await rm(path, { force: true });
  if (table === null) return null;
  await mkdir(userDataDir, { recursive: true });
  await writeFile(path, JSON.stringify(table), { mode: 0o600 });
  return path;
}

interface TableEdit {
  // The relays that the table gains, or that replace another one, by rule id.
  put?: ReadonlyMap<string, LiveRule>;
  drop?: ReadonlySet<string>;
}

export class RunningRules {
  readonly rules = new Map<string, LiveRule>();
  // Set while the engine runs. Before that, a rule change reaches the database only.
  automation: RuleAutomation | null = null;
  timezone: string | null = null;
  ended = false;
  // The tab rules that no tab named at the last sweep.
  unnamedTabRules: ReadonlySet<string> = new Set();
  // The relays that connect for a set, before the table names them.
  private readonly starting = new Set<LiveRule>();
  domains: ProxyRouteDomain[] = [];

  constructor(
    readonly profileId: string,
    readonly engine: InstalledEngine,
    private readonly runtime: RuleRuntime,
  ) {}

  // True while the engine takes a change.
  get open(): boolean {
    return !this.ended && this.automation !== null;
  }

  // Opens a relay for each rule, with no upstream yet.
  async openRelays(rules: readonly ProxyRuleRecord[]): Promise<void> {
    this.domains = routeDomainsOf(rules);
    for (const rule of rules) this.rules.set(rule.id, await this.runtime.open(rule.id, rule.proxyId));
  }

  table(domains: ProxyRouteDomain[] = this.domains, edit: TableEdit = {}): ProxyRouteTable {
    const ports = new Map([...this.rules].map(([ruleId, rule]) => [ruleId, rule.relay.port]));
    for (const [ruleId, rule] of edit.put ?? []) ports.set(ruleId, rule.relay.port);
    for (const ruleId of edit.drop ?? []) ports.delete(ruleId);
    return { routes: [...ports].map(([rule, port]) => ({ rule, port })), domains };
  }

  // Replaces the table of the engine. The map of relays changes later, when the caller has
  // saved the rule, so a failed call leaves this object as it was.
  async send(domains: ProxyRouteDomain[], edit: TableEdit = {}): Promise<void> {
    await this.call((automation) => automation.setProxyRoutes(this.table(domains, edit)));
    this.domains = domains;
  }

  tabs(): Promise<TabInfo[]> {
    return this.call((automation) => automation.listTabs());
  }

  async call<T>(run: (automation: RuleAutomation) => Promise<T>): Promise<T> {
    if (this.ended || this.automation === null) throw notLaunched(this.profileId);
    try {
      return await run(this.automation);
    } catch (error) {
      if (!this.open) throw notLaunched(this.profileId);
      if (lacksEngineMethod(error)) throw engineLacksRules(this.engine.version, error);
      throw error;
    }
  }

  // Connects the relay of a set, until limit aborts. The end of the session closes the relay,
  // which ends the connect.
  async connect(rule: LiveRule, limit?: AbortSignal): Promise<void> {
    if (!this.open) throw notLaunched(this.profileId);
    this.starting.add(rule);
    try {
      await this.runtime.connect(this.profileId, rule, this.timezone, limit);
    } catch (error) {
      throw this.ended ? notLaunched(this.profileId) : error;
    } finally {
      this.starting.delete(rule);
    }
    if (!this.open) throw notLaunched(this.profileId);
  }

  // Puts the relay of a saved rule in use. A session that ended meanwhile closes it at once.
  async take(ruleId: string, rule: LiveRule): Promise<void> {
    this.rules.set(ruleId, rule);
    if (this.ended) await this.runtime.close(rule);
  }

  async close(ruleId: string): Promise<void> {
    const rule = this.rules.get(ruleId);
    this.rules.delete(ruleId);
    if (rule) await this.runtime.close(rule);
  }

  async end(): Promise<void> {
    this.ended = true;
    await Promise.all([...this.rules.values(), ...this.starting].map((rule) => this.runtime.close(rule)));
  }
}
