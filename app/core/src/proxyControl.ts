// Build the stores behind the provider and script proxies (spec
// 2026-11-19-programmable-proxy 2.9, 2.10) and the proxy rules (tab-and-domain-proxy
// spec 2.8) from the app database and the keychain.

import type { Db } from "@antidetect/profiles";
import {
  createJsonHttpClient,
  type GateRunDeps,
  type JsonHttpClient,
  type KeychainStore,
  type LeaseClock,
  type LeaseRecoveryPolicy,
  type ProxyChecker,
} from "@antidetect/proxy";
import { AccountPool } from "./accountPool.ts";
import { AddressHolds } from "./addressHolds.ts";
import type { ProbeIdentity } from "./launchDevice.ts";
import { LeaseStore } from "./leaseStore.ts";
import { ProxyAccountStore } from "./proxyAccounts.ts";
import { ProviderKeyStore } from "./providerKeys.ts";
import { realGateRunDeps } from "./proxyGate.ts";
import { ProxyCountryService } from "./proxyCountries.ts";
import { ProxyLeaseService } from "./proxyLeases.ts";
import { ProxySecretStore } from "./proxySecrets.ts";
import type { ProxyStore } from "./proxyStore.ts";
import { createEngineRouteSupport, type EngineRouteSupport } from "./proxyRules/engineRouteSupport.ts";
import { RuleLifecycle, type ProxyRuleDeps } from "./proxyRules/ruleLifecycle.ts";
import { RuleRecords } from "./proxyRules/ruleRecords.ts";
import { createRuleRuntime } from "./proxyRules/ruleRuntime.ts";
import { ProxyRuleService } from "./proxyRules/ruleService.ts";
import { ProxyRuleStore } from "./proxyRules/ruleStore.ts";
import { ProxyScriptStore } from "./scriptStore.ts";

// The Webshare source skips the exits of the last 5 events (spec 2.6).
const RECENT_EXIT_COUNT = 5;
// A core without core settings, such as a test core, runs no recovery.
const NO_RECOVERY: LeaseRecoveryPolicy = { enabled: false, firstSeconds: 30, maxSeconds: 300 };

export interface ProxyControlDeps {
  db: Db;
  keychain: KeychainStore;
  proxyStore: ProxyStore;
  checker: ProxyChecker;
  identityFor: (profileId: string) => Promise<ProbeIdentity>;
  // The lease recovery of the core settings. Absent, no lease recovers.
  recoverySettings?: () => LeaseRecoveryPolicy;
  // Fake probe transport for tests. Absent, the gate probes go through the lease.
  gateRun?: GateRunDeps;
  // The client of the Webshare list and the country lists. Absent, a real undici client runs.
  http?: JsonHttpClient;
  clock?: LeaseClock;
  sleep?: (ms: number) => Promise<void>;
  // The engine arguments of every launch, which can hold the test switches of the fake engine.
  engineArgs?: readonly string[];
  // Absent, the core reads the engine binary (tab-and-domain-proxy D14).
  engineRoutes?: EngineRouteSupport;
  // The times of the proxy rules, for a test.
  ruleTimes?: { holdMs?: number; restoreSettleMs?: number; tabSweepMs?: number; setLimitMs?: number };
}

export interface ProxyControl {
  proxyLeases: ProxyLeaseService;
  proxyScripts: ProxyScriptStore;
  proxySecrets: ProxySecretStore;
  proxyAccounts: ProxyAccountStore;
  // The address that each Webshare lease slot holds, for unique assignment and the pool counts.
  addressHolds: AddressHolds;
  accountPool: AccountPool;
  providerKeys: ProviderKeyStore;
  proxyCountries: ProxyCountryService;
  // How the gate probes reach the exit, for the script test.
  proxyGateRun: GateRunDeps;
  // The proxy per tab and per domain: the changes, the launch side and the whole-profile copies.
  proxyRules: ProxyRuleService;
  proxyRuleLifecycle: RuleLifecycle;
  proxyRuleRecords: RuleRecords;
}

export function createProxyControl(deps: ProxyControlDeps): ProxyControl {
  const proxyScripts = new ProxyScriptStore(deps.db);
  const proxySecrets = new ProxySecretStore(deps.keychain);
  const proxyAccounts = new ProxyAccountStore(deps.db, proxySecrets);
  const account = proxyAccounts.resolve.bind(proxyAccounts);
  const leases = new LeaseStore(deps.db, deps.keychain);
  const addressHolds = new AddressHolds(deps.db);
  addressHolds.seedFromLeases();
  leases.clearAllRecovery();
  const proxyGateRun = deps.gateRun ?? realGateRunDeps;
  const http = deps.http ?? createJsonHttpClient();
  const proxyLeases = new ProxyLeaseService({
    proxyStore: deps.proxyStore,
    leases,
    checker: deps.checker,
    identityFor: deps.identityFor,
    recoverySettings: deps.recoverySettings ?? (() => NO_RECOVERY),
    sources: {
      secrets: proxySecrets.reader(),
      http,
      scripts: proxyScripts,
      recentExits: (profileId) => Promise.resolve(leases.recentExits(profileId, RECENT_EXIT_COUNT)),
      account,
      accountSettings: proxyAccounts.leaseSettings.bind(proxyAccounts),
      holds: addressHolds,
    },
    gateRun: proxyGateRun,
    ...(deps.clock ? { clock: deps.clock } : {}),
    ...(deps.sleep ? { sleep: deps.sleep } : {}),
  });
  const proxyCountries = new ProxyCountryService({ secrets: proxySecrets.reader(), http, scripts: proxyScripts, account });
  const providerKeys = new ProviderKeyStore(deps.keychain);
  const ruleDeps: ProxyRuleDeps = {
    store: new ProxyRuleStore(deps.db),
    proxyStore: deps.proxyStore,
    proxyLeases,
    proxyScripts,
    proxyAccounts,
    checker: deps.checker,
    runtime: createRuleRuntime({ proxyStore: deps.proxyStore, proxyLeases, checker: deps.checker, ...deps.ruleTimes }),
    engineRoutes: deps.engineRoutes ?? createEngineRouteSupport(deps.engineArgs),
    ...deps.ruleTimes,
  };
  const proxyRuleLifecycle = new RuleLifecycle(ruleDeps);
  return {
    proxyLeases,
    proxyScripts,
    proxySecrets,
    proxyAccounts,
    addressHolds,
    accountPool: new AccountPool({ accounts: proxyAccounts, secrets: proxySecrets.reader(), http }),
    providerKeys,
    proxyCountries,
    proxyGateRun,
    proxyRules: new ProxyRuleService(ruleDeps, proxyRuleLifecycle),
    proxyRuleLifecycle,
    proxyRuleRecords: new RuleRecords(ruleDeps, proxyRuleLifecycle),
  };
}
