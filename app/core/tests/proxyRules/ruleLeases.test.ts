// The leases of the proxy rules (tab-and-domain-proxy D10): two rules with one provider hold
// two sessions, each renews alone, and each runs its own exit gate. A fake clock and a stub
// check stand in for the provider, and a stub engine takes the tables.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ProxyRouteTable, TabInfo } from "@antidetect/contracts";
import { openDatabase, SqliteProfileStore, type Db } from "@antidetect/profiles";
import { createInMemoryKeychain, type LeaseClock } from "@antidetect/proxy";
import { createProxyControl, fakeEngineList, LeaseStore, ProxyStore, type ProxyControl } from "../../src/index.ts";
import type { RuleAutomation } from "../../src/proxyRules/runningRules.ts";
import type { RuleLaunch } from "../../src/proxyRules/ruleLifecycle.ts";
import { stubLeaseChecker } from "../support/proxyHarness.ts";

const MINUTE = 60_000;

interface ManualClock extends LeaseClock {
  advance(ms: number): Promise<void>;
}

function manualClock(): ManualClock {
  let time = Date.now();
  let nextId = 1;
  const timers = new Map<number, { at: number; run: () => void }>();
  return {
    now: () => time,
    setTimeout(run, ms) {
      timers.set(nextId, { at: time + ms, run });
      return nextId++;
    },
    clearTimeout: (id) => void timers.delete(id as number),
    async advance(ms) {
      time += ms;
      for (const [id, timer] of [...timers]) {
        if (timer.at > time) continue;
        timers.delete(id);
        timer.run();
      }
      for (let turn = 0; turn < 20; turn += 1) await new Promise((resolve) => setImmediate(resolve));
    },
  };
}

describe("the leases of two rules with one provider", () => {
  let dir: string;
  let db: Db;
  let control: ProxyControl;
  let clock: ManualClock;
  let leases: LeaseStore;
  let launch: RuleLaunch;
  let profileId: string;
  let tables: ProxyRouteTable[];
  let keychain: ReturnType<typeof createInMemoryKeychain>;
  let checker: ReturnType<typeof stubLeaseChecker>;
  let automation: RuleAutomation;
  let tabs: TabInfo[];

  const iproyal = (lifetimeMinutes: number, more: object = {}) => ({ source: "provider", provider: "iproyal", country: "US", lifetimeMinutes, ...more });
  const faults = (ruleId: string) => leases.events(profileId, 100, ruleId).map((event) => event.fault);
  const count = (table: string) => db.prepare(`SELECT COUNT(*) FROM ${table}`).pluck().get();
  const start = () => control.proxyRuleLifecycle.start(profileId, fakeEngineList([141])[0]!, join(dir, "user-data"));
  const liveRule = (ruleId: string) => control.proxyRuleLifecycle.runningRules(profileId)!.rules.get(ruleId)!;
  // Holds the next check until release. Later checks run.
  const holdCheck = () => {
    const run = checker.check.bind(checker);
    let resume = (): void => {};
    let reached = (): void => {};
    const started = new Promise<void>((resolve) => (reached = resolve));
    checker.check = async (config, timezone) => {
      checker.check = run;
      reached();
      await new Promise<void>((resolve) => (resume = resolve));
      return checker.check(config, timezone);
    };
    const release = (): Promise<void> => {
      resume();
      return clock.advance(0);
    };
    return { started, release };
  };
  const failChecks = () => {
    const run = checker.check;
    checker.check = async () => ({ reachable: false, timezoneMismatch: false, dnsThroughProxy: false, webrtcExitOnly: true, error: "dead" });
    return () => void (checker.check = run);
  };
  const passwordOf = async (ruleId: string) => (await leases.load(profileId, ruleId))?.password;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-rule-leases-"));
    db = openDatabase(join(dir, "app.db"));
    keychain = createInMemoryKeychain({ "proxy-secret/iproyal.username": "user", "proxy-secret/iproyal.password": "base" });
    profileId = (await new SqliteProfileStore({ db, dataRoot: dir }).create({ name: "L", deviceProfileId: "dev" })).id;
    clock = manualClock();
    checker = stubLeaseChecker("US");
    control = createProxyControl({
      db,
      keychain,
      proxyStore: new ProxyStore(db, keychain),
      checker,
      identityFor: async () => ({ userAgent: "Mozilla/5.0 Test", acceptLanguage: "en-US" }),
      clock,
      sleep: async () => {},
      ruleTimes: { restoreSettleMs: 10 },
    });
    leases = new LeaseStore(db, keychain);
    tables = [];
    tabs = [];
    automation = {
      listTabs: async () => tabs,
      async newTab(options) {
        const tab = { id: "tab-1", url: "about:blank", title: "", windowId: "w1", active: true, default: true, proxyRule: options!.proxyRule! };
        tabs.push(tab);
        return tab;
      },
      setTabProxy: () => Promise.reject(new Error("no tab in this test")),
      async setProxyRoutes(table) {
        tables.push(table);
        return { ok: true };
      },
    };
    launch = await start();
    launch.attach(automation, "America/Chicago");
  });

  afterEach(async () => {
    await launch.end();
    db.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("are two sessions, and each renews at its own expiry", async () => {
    const short = (await control.proxyRules.setDomainRule(profileId, ["short.example.com"], iproyal(10))).rule.id;
    const long = (await control.proxyRules.setDomainRule(profileId, ["long.example.com"], iproyal(60))).rule.id;
    const before = { short: await passwordOf(short), long: await passwordOf(long) };
    expect(before.short).toMatch(/_session-\w{8}_lifetime-10m$/);
    expect(before.long).toMatch(/_session-\w{8}_lifetime-60m$/);
    expect(new Set(tables.at(-1)!.routes.map((route) => route.port)).size).toBe(2);

    await clock.advance(10 * MINUTE);
    expect(faults(short)).toEqual(["expired", "acquired"]);
    expect(faults(long)).toEqual(["acquired"]);
    expect(await passwordOf(short)).not.toBe(before.short);
    expect(await passwordOf(long)).toBe(before.long);
    // The profile proxy has no lease of its own here.
    expect(leases.dto(profileId)).toBeNull();

    const other = await control.proxyRules.renew(profileId, long);
    expect(other).toMatchObject({ id: long, state: "ok" });
    expect(faults(long)).toEqual(["manual", "acquired"]);
    expect(faults(short)).toEqual(["expired", "acquired"]);
  });

  it("stop with the session, and the next launch takes each stored lease again", async () => {
    const rule = (await control.proxyRules.setDomainRule(profileId, ["short.example.com"], iproyal(60))).rule.id;
    const held = await passwordOf(rule);
    await launch.end();
    const renewed = await control.proxyRules.renew(profileId, rule);
    expect(renewed.state).toBe("ok");
    expect(await passwordOf(rule)).not.toBe(held);
    const stored = await passwordOf(rule);
    launch = await start();
    const live = liveRule(rule);
    await live.connecting;
    expect(live.manager!.current()!.password).toBe(stored);
    expect(faults(rule)).toEqual(["reused", "exit_changed", "manual", "acquired"]);

    await launch.end();
    await clock.advance(120 * MINUTE);
    expect(faults(rule)).toHaveLength(4);
  });

  it("renews the lease under the rule after a change of its proxy swapped the leases", async () => {
    const rule = (await control.proxyRules.setDomainRule(profileId, ["short.example.com"], iproyal(60))).rule.id;
    await control.proxyRules.changeDomainRule(profileId, rule, { proxy: iproyal(10) });
    const swapped = await passwordOf(rule);
    expect(swapped).toMatch(/_lifetime-10m$/);
    await clock.advance(10 * MINUTE);
    expect(faults(rule)).toEqual(["expired", "acquired"]);
    expect(await passwordOf(rule)).not.toBe(swapped);
    expect(db.prepare("SELECT rule_id FROM proxy_leases").pluck().all()).toEqual([rule]);
    expect(count("proxies")).toBe(1);
  });

  it.each([
    ["works", false],
    ["fails", true],
  ])("keeps the new lease when a renewal of the replaced proxy %s later", async (_name, fails) => {
    const rule = (await control.proxyRules.setDomainRule(profileId, ["short.example.com"], iproyal(10))).rule.id;
    const held = holdCheck();
    await clock.advance(10 * MINUTE);
    await held.started;
    await control.proxyRules.changeDomainRule(profileId, rule, { proxy: iproyal(60) });
    if (fails) failChecks();
    await held.release();
    expect(await passwordOf(rule)).toMatch(/_lifetime-60m$/);
    expect(await passwordOf(rule)).toBe(liveRule(rule).manager!.current()!.password);
    expect(faults(rule)).toEqual(["acquired"]);
  });

  it("leaves no lease and no password of a removed rule after its renewal ends", async () => {
    const rule = (await control.proxyRules.setDomainRule(profileId, ["short.example.com"], iproyal(10))).rule.id;
    const held = holdCheck();
    await clock.advance(10 * MINUTE);
    await held.started;
    await control.proxyRules.removeDomainRule(profileId, rule);
    await held.release();
    expect(leases.dto(profileId, rule)).toBeNull();
    expect(await keychain.get(`proxy-lease/${profileId}/${rule}/password`)).toBeNull();
  });

  describe.each([
    ["removed", (rule: string) => control.proxyRules.removeDomainRule(profileId, rule)],
    ["changed to a manual proxy", (rule: string) => control.proxyRules.changeDomainRule(profileId, rule, { proxy: "http://proxy.example.net:8080" })],
    ["removed by a team record", () => control.proxyRuleRecords.replaceDomainRules(profileId, [])],
    ["changed by a team record", (rule: string) => control.proxyRuleRecords.replaceDomainRules(profileId, [{ id: rule, domains: ["short.example.com"], proxy: { type: "HTTP", host: "proxy.example.net", port: 8080 } }])],
  ] as const)("a rule %s while a renewal of its lease runs", (_change, change) => {
    const nothingStays = async (rule: string) => {
      expect([count("proxy_leases"), count("proxy_lease_events")]).toEqual([0, 0]);
      expect(await keychain.get(`proxy-lease/${profileId}/${rule}/password`)).toBeNull();
    };
    const renewing = async () => {
      const held = holdCheck();
      await clock.advance(10 * MINUTE);
      await held.started;
      return held;
    };
    const leasedRule = async () => (await control.proxyRules.setDomainRule(profileId, ["short.example.com"], iproyal(10))).rule.id;

    it("leaves no lease after the launch reconciles", async () => {
      const rule = await leasedRule();
      await launch.end();
      launch = await start();
      await liveRule(rule).connecting;
      const held = await renewing();
      await change(rule);
      await held.release();
      await nothingStays(rule);
      launch.attach(automation, "America/Chicago");
      await control.proxyRules.clearDomains(profileId, ["absent.example.com"]);
      await nothingStays(rule);
      const routed = (await control.proxyRules.list(profileId, null)).domainRules.map((saved) => saved.id);
      expect(tables.at(-1)!.routes.map((route) => route.rule)).toEqual(routed);
    });

    it("leaves no lease after the launch fails", async () => {
      const rule = await leasedRule();
      await launch.end();
      launch = await start();
      await liveRule(rule).connecting;
      const held = await renewing();
      await change(rule);
      await held.release();
      await launch.end();
      await nothingStays(rule);
    });

    it("leaves no lease after the engine closes", async () => {
      const rule = await leasedRule();
      const held = await renewing();
      launch.detach();
      await change(rule);
      await held.release();
      await launch.end();
      await nothingStays(rule);
    });
  });

  it("renews the first lease of a launch after it starts, and holds no second manager", async () => {
    const rule = (await control.proxyRules.setDomainRule(profileId, ["short.example.com"], iproyal(10))).rule.id;
    await launch.end();
    const held = holdCheck();
    launch = await start();
    await held.started;
    const renewal = control.proxyRules.renew(profileId, rule);
    await held.release();
    expect(await renewal).toMatchObject({ state: "ok" });
    expect(faults(rule)).toEqual(["manual", "reused", "exit_changed", "acquired"]);
    await clock.advance(10 * MINUTE);
    expect(faults(rule).filter((fault) => fault === "expired")).toHaveLength(1);
  });

  it("keeps a lease that a changed rule got during the launch", async () => {
    const rule = (await control.proxyRules.setDomainRule(profileId, ["short.example.com"], iproyal(10))).rule.id;
    await launch.end();
    launch = await start();
    await liveRule(rule).connecting;
    await control.proxyRules.changeDomainRule(profileId, rule, { proxy: iproyal(60) });
    expect(await control.proxyRules.renew(profileId, rule)).toMatchObject({ id: rule, state: "ok" });
    const renewed = await passwordOf(rule);
    expect(renewed).toMatch(/_lifetime-60m$/);
    launch.attach(automation, "America/Chicago");
    await control.proxyRules.clearDomains(profileId, ["absent.example.com"]);
    await liveRule(rule).connecting;
    expect(liveRule(rule).manager!.current()!.password).toBe(renewed);
  });

  it("keeps the lease of the running session when the start of an ended session ends later", async () => {
    const proxy = iproyal(60, { policy: { onLaunch: "fresh" } });
    const rule = (await control.proxyRules.setDomainRule(profileId, ["short.example.com"], proxy)).rule.id;
    await launch.end();
    const held = holdCheck();
    launch = await start();
    await held.started;
    await launch.end();

    launch = await start();
    await liveRule(rule).connecting;
    const current = () => liveRule(rule).manager!.current()!.password;
    const before = current();
    await held.release();
    expect(await passwordOf(rule)).toBe(before);
    // The renew reaches the manager behind the live relay.
    await control.proxyRules.renew(profileId, rule);
    expect(current()).not.toBe(before);
    expect(await passwordOf(rule)).toBe(current());
  });

  it.each([
    ["a provider", () => iproyal(60)],
    ["a manual proxy", () => "http://proxy.example.net:8080"],
  ])("ends a set of %s that still checks with the session, and holds no launch", async (_name, proxy) => {
    const held = holdCheck();
    const set = control.proxyRules.setDomainRule(profileId, ["slow.example.com"], proxy()).catch((error: unknown) => error);
    await held.started;
    launch.detach();
    await launch.end();
    launch = await start();
    expect(await set).toMatchObject({ code: "not_launched" });
    await held.release();
    for (const table of ["proxy_rules", "proxy_leases", "proxy_lease_events", "proxies"]) expect(count(table), table).toBe(0);
  });

  it("drops the rule of a closed tab after a launch while its lease still starts", async () => {
    await control.proxyRules.newTab(profileId, {}, iproyal(60));
    await launch.end();
    tabs.length = 0;
    const held = holdCheck();
    launch = await start();
    launch.attach(automation, "America/Chicago");
    await held.started;
    await vi.waitFor(() => expect(count("proxy_rules")).toBe(0));
    const { rule } = await control.proxyRules.setDomainRule(profileId, ["other.example.com"], iproyal(60));
    await held.release();
    expect(db.prepare("SELECT rule_id FROM proxy_leases").pluck().all()).toEqual([rule.id]);
  });

  it("reads ok again when the lease of a failed check renewed to a working exit", async () => {
    const rule = (await control.proxyRules.setDomainRule(profileId, ["short.example.com"], iproyal(10))).rule.id;
    const recover = failChecks();
    expect(await control.proxyRules.check(profileId, rule)).toMatchObject({ state: "failed", reason: expect.stringContaining("dead") });
    expect((await control.proxyRules.list(profileId, null)).domainRules).toMatchObject([{ state: "failed" }]);
    recover();
    await clock.advance(10 * MINUTE);
    expect((await control.proxyRules.list(profileId, null)).domainRules).toMatchObject([{ state: "ok", reason: null }]);
  });
});
