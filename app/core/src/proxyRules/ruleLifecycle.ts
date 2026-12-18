// The launch side of the proxy rules (tab-and-domain-proxy spec 2.7, 2.8, D14), and the steps
// that a set and a launch share. A launch opens a relay per rule, writes the routes file and
// starts the upstreams beside the engine, so a rule that fails never holds or stops a launch.

import { rm } from "node:fs/promises";
import type { ProxyChecker } from "@antidetect/proxy";
import type { InstalledEngine } from "../engineStore.ts";
import type { ProxyInputDeps } from "../proxyInputCheck.ts";
import type { ProxyLeaseService } from "../proxyLeases.ts";
import type { ProxyStore } from "../proxyStore.ts";
import type { ProxyScriptStore } from "../scriptStore.ts";
import type { EngineRouteSupport } from "./engineRouteSupport.ts";
import { createKeyedQueue } from "./keyedQueue.ts";
import { engineLacksRules, messageOf, notLaunched } from "./ruleErrors.ts";
import type { LiveRule, RuleRuntime } from "./ruleRuntime.ts";
import { routeDomainsOf, RunningRules, writeRoutesFile, type RuleAutomation } from "./runningRules.ts";
import type { ProxyRuleRecord, ProxyRuleStore } from "./ruleStore.ts";
import { CALL_LIMIT_MS, inTime, queuedInTime } from "./timeLimit.ts";

// The browser restores its tabs at the start, some after the launch answers. A tab rule that
// no tab names by then belongs to a closed tab.
export const RESTORE_SETTLE_MS = 5_000;
const TAB_SWEEP_MS = 60_000;

export interface ProxyRuleDeps extends ProxyInputDeps {
  proxyScripts: Pick<ProxyScriptStore, "exists" | "get">;
  store: ProxyRuleStore;
  proxyStore: ProxyStore;
  proxyLeases: ProxyLeaseService;
  checker: ProxyChecker;
  runtime: RuleRuntime;
  engineRoutes: EngineRouteSupport;
  restoreSettleMs?: number;
  tabSweepMs?: number;
  setLimitMs?: number;
  log?: (line: string) => void;
}

// A relay that a set starts. A changed rule starts under a spare id.
export interface RuleStart {
  ruleId: string;
  proxyId: string;
}

// What the session manager holds of one launch.
export interface RuleLaunch {
  // null for a profile with no rule: the launch passes no switch.
  routesPath: string | null;
  // The engine runs. timezone is the one of the launch.
  attach(automation: RuleAutomation, timezone: string): void;
  // The engine starts to close. The relays stay for its last requests, and a change in flight
  // fails with not_launched.
  detach(): void;
  // Closes every relay and lease and removes the routes file. A second call does nothing.
  end(): Promise<void>;
}

export interface LaunchRules {
  // Refuses a profile with a rule on an engine that cannot route it.
  assertEngine(profileId: string, engine: InstalledEngine): Promise<void>;
  start(profileId: string, engine: InstalledEngine, userDataDir: string): Promise<RuleLaunch>;
}

export class RuleLifecycle implements LaunchRules {
  // The changes and launches of one profile run one after the other.
  readonly inOrder = createKeyedQueue();
  private readonly running = new Map<string, RunningRules>();
  // Ends in progress. A new launch writes the routes file only after the old one is gone.
  private readonly endings = new Map<string, Promise<void>>();

  constructor(private readonly deps: ProxyRuleDeps) {}

  // Runs a call that waits for a proxy, with a signal that aborts at the limit of the call.
  inTime<T>(work: (limit: AbortSignal) => Promise<T>): Promise<T> {
    return inTime(this.deps.setLimitMs ?? CALL_LIMIT_MS, work);
  }

  // The same for a change, which runs in the order of the profile. The wait counts too.
  inOrderInTime<T>(profileId: string, work: (limit: AbortSignal) => Promise<T>): Promise<T> {
    return queuedInTime(this.deps.setLimitMs ?? CALL_LIMIT_MS, (task) => this.inOrder(profileId, task), work);
  }

  runningRules(profileId: string): RunningRules | undefined {
    return this.running.get(profileId);
  }

  // The rules of a profile whose engine runs and takes a change.
  attached(profileId: string): RunningRules | undefined {
    const live = this.running.get(profileId);
    return live?.open ? live : undefined;
  }

  requireAttached(profileId: string): RunningRules {
    const live = this.attached(profileId);
    if (!live) throw notLaunched(profileId);
    return live;
  }

  async requireRouting(live: RunningRules): Promise<void> {
    if (!(await this.deps.engineRoutes(live.engine))) throw engineLacksRules(live.engine.version);
  }

  async assertEngine(profileId: string, engine: InstalledEngine): Promise<void> {
    if (this.deps.store.list(profileId).length === 0) return;
    if (!(await this.deps.engineRoutes(engine))) throw engineLacksRules(engine.version);
  }

  start(profileId: string, engine: InstalledEngine, userDataDir: string): Promise<RuleLaunch> {
    return this.inOrder(profileId, async () => {
      await this.assertEngine(profileId, engine);
      await this.endings.get(profileId);
      const rules = this.deps.store.list(profileId);
      const live = new RunningRules(profileId, engine, this.deps.runtime);
      let routesPath: string | null = null;
      let purge: NodeJS.Timeout | undefined;
      let sweep: NodeJS.Timeout | undefined;
      let ending: Promise<void> | undefined;
      const close = async (): Promise<void> => {
        clearTimeout(purge);
        clearInterval(sweep);
        if (this.running.get(profileId) === live) this.running.delete(profileId);
        await live.end();
        if (routesPath !== null) await rm(routesPath, { force: true });
      };
      const end = (): Promise<void> => {
        if (ending) return ending;
        const run = close().finally(() => {
          if (this.endings.get(profileId) === run) this.endings.delete(profileId);
        });
        ending = run;
        this.endings.set(profileId, run);
        return run;
      };
      this.running.set(profileId, live);
      try {
        await live.openRelays(rules);
        routesPath = await writeRoutesFile(userDataDir, rules.length > 0 ? live.table() : null);
      } catch (error) {
        await end();
        throw error;
      }
      for (const rule of live.rules.values()) this.deps.runtime.connectAtLaunch(profileId, rule);
      const attach = (automation: RuleAutomation, timezone: string): void => {
        if (live.ended) return;
        live.automation = automation;
        live.timezone = timezone;
        this.background(live, "the rules saved during the launch", () => this.reconcile(profileId));
        // The browser is a child of this process, so each core sweeps its own profiles.
        sweep = setInterval(() => this.background(live, "the tab rules of closed tabs", () => this.sweepTabRules(live)), this.deps.tabSweepMs ?? TAB_SWEEP_MS);
        sweep.unref();
        if (!rules.some((rule) => rule.kind === "tab")) return;
        purge = setTimeout(() => this.background(live, "the tab rules of closed tabs", () => this.dropUnnamedTabRules(live)), this.deps.restoreSettleMs ?? RESTORE_SETTLE_MS);
        purge.unref();
      };
      const detach = (): void => {
        live.automation = null;
      };
      return { routesPath, attach, detach, end };
    });
  }

  // Brings a running profile to the rules of the database, after a change that another path
  // saved. The caller holds the queue of the profile.
  async reconcile(profileId: string): Promise<void> {
    const live = this.attached(profileId);
    if (!live) return;
    const rules = this.deps.store.list(profileId);
    const byId = new Map(rules.map((rule) => [rule.id, rule]));
    const stale = [...live.rules].filter(([id, rule]) => byId.get(id)?.proxyId !== rule.proxyId);
    const fresh = rules.filter((rule) => live.rules.get(rule.id)?.proxyId !== rule.proxyId);
    const domains = routeDomainsOf(rules);
    if (stale.length === 0 && fresh.length === 0 && JSON.stringify(domains) === JSON.stringify(live.domains)) return;
    try {
      for (const [id] of stale) live.rules.delete(id);
      for (const rule of fresh) await live.take(rule.id, await this.deps.runtime.open(rule.id, rule.proxyId));
      await live.send(domains);
    } finally {
      // Last, so no new relay gets a port that the engine still has for an old one.
      await Promise.all(stale.map(([, rule]) => this.deps.runtime.close(rule)));
    }
    for (const rule of fresh) this.deps.runtime.connectAtLaunch(profileId, live.rules.get(rule.id)!);
  }

  // Opens the relays of one set and connects them at the same time, before any request can
  // reach them. They share the limit of the set. A failure leaves no relay and no lease, and
  // throws what refusal makes of the first error.
  async startRules(
    live: RunningRules,
    starts: readonly RuleStart[],
    limit: AbortSignal | undefined,
    refusal: (index: number, error: unknown) => unknown = (_index, error) => error,
  ): Promise<LiveRule[]> {
    const opened: LiveRule[] = [];
    try {
      for (const { ruleId, proxyId } of starts) opened.push(await this.deps.runtime.open(ruleId, proxyId));
      await Promise.all(
        opened.map((rule, index) =>
          live.connect(rule, limit).catch((error: unknown) => {
            throw refusal(index, error);
          }),
        ),
      );
      return opened;
    } catch (error) {
      await this.closeStarted(live, opened);
      throw error;
    }
  }

  // Takes the started rules back out of the engine after a later step of their set failed.
  async undoTable(live: RunningRules, started: readonly LiveRule[]): Promise<void> {
    try {
      await live.send(routeDomainsOf(this.deps.store.list(live.profileId)));
    } catch (error) {
      // The caller throws the failure of the set itself. An ended session has no table.
      if (live.open) this.log(live.profileId, "the route table of before a failed change", error);
    }
    await this.closeStarted(live, started);
  }

  // Removes the rule with its relay, its lease, its proxies row and its secrets.
  async discard(rule: ProxyRuleRecord): Promise<void> {
    this.deps.store.remove(rule.profileId, rule.id);
    await this.dropProxy(rule);
  }

  // Ends the proxy that a rule no longer uses. A relay that the engine still names stops its
  // lease first, also while the engine launches or closes. Else a renewal that ends later saves
  // its lease under the rule.
  async dropProxy(rule: ProxyRuleRecord): Promise<void> {
    const relay = this.running.get(rule.profileId)?.rules.get(rule.id);
    if (relay?.proxyId === rule.proxyId) this.deps.runtime.disconnect(relay);
    await this.deps.proxyLeases.forget(rule.profileId, true, rule.id);
    await this.deps.proxyStore.removeUnshared(rule.proxyId, "");
  }

  // Removes the tab rules that no open tab names, of all tab rules or of among.
  async dropUnnamedTabRules(live: RunningRules, among?: ReadonlySet<string>): Promise<void> {
    const gone = (await this.unnamedTabRules(live)).filter((rule) => among === undefined || among.has(rule.id));
    if (gone.length === 0) return;
    await live.send(live.domains, { drop: new Set(gone.map((rule) => rule.id)) });
    for (const rule of gone) {
      await live.close(rule.id);
      await this.discard(rule);
    }
  }

  // A tab rule ends with its tab (D9). It goes at the second sweep in a row that finds no tab,
  // because a browser that quits closes its tabs first and restores them at the next launch.
  private async sweepTabRules(live: RunningRules): Promise<void> {
    const before = live.unnamedTabRules;
    const unnamed = (await this.unnamedTabRules(live)).map((rule) => rule.id);
    live.unnamedTabRules = new Set(unnamed);
    const gone = new Set(unnamed.filter((id) => before.has(id)));
    if (gone.size > 0) await this.dropUnnamedTabRules(live, gone);
  }

  private async unnamedTabRules(live: RunningRules): Promise<ProxyRuleRecord[]> {
    const rules = this.deps.store.list(live.profileId, "tab");
    if (rules.length === 0) return [];
    const named = new Set((await live.tabs()).map((tab) => tab.proxyRule));
    return rules.filter((rule) => !named.has(rule.id));
  }

  private async closeStarted(live: RunningRules, started: readonly LiveRule[]): Promise<void> {
    await Promise.all(started.map((rule) => this.deps.runtime.close(rule)));
    for (const rule of started) await this.deps.proxyLeases.forget(live.profileId, true, rule.ruleId);
  }

  private background(live: RunningRules, what: string, work: () => Promise<void>): void {
    this.inOrder(live.profileId, () => (live.open ? work() : Promise.resolve())).catch((error: unknown) => {
      if (live.open) this.log(live.profileId, what, error);
    });
  }

  private log(profileId: string, what: string, error: unknown): void {
    const log = this.deps.log ?? ((line: string) => process.stderr.write(`${line}\n`));
    log(`proxy rules: profile ${profileId}: ${what}: ${messageOf(error)}`);
  }
}
