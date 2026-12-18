// The warm-up service of profile-warmup spec 2.2: the stores, the site lists,
// the gates, the session runner, the plan service and the 30 s tick, composed
// over the core's SessionManager and its shared ToolDispatcher (D1).

import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import type { ToolDispatcher } from "@antidetect/mcp";
import type { Db, ProfileStore } from "@antidetect/profiles";
import type { DeviceDb } from "../deviceDb.ts";
import type { ProxyCheckResult } from "../dto.ts";
import { HttpError } from "../errors.ts";
import type { ProfileOptionsStore } from "../profileOptionsStore.ts";
import type { ProxyLeaseService } from "../proxyLeases.ts";
import type { ProxyStore } from "../proxyStore.ts";
import type { SelfTestStore } from "../selfTestStore.ts";
import type { SessionManager } from "../sessionManager.ts";
import { systemClock, type WarmupClock } from "./clock.ts";
import { WarmupEventStore } from "./eventStore.ts";
import type { GateDeps, GateSiteLists } from "./gates.ts";
import { WarmupLoginWallStore } from "./loginWallStore.ts";
import { loadWarmupPhrases } from "./phrases.ts";
import { WarmupPlanService } from "./planService.ts";
import { WarmupPlanStore } from "./planStore.ts";
import { WarmupScheduler } from "./scheduler.ts";
import { createSessionRunner, type WarmupCaptcha } from "./sessionRunner.ts";
import { WarmupSessionStore } from "./sessionStore.ts";
import { BUILTIN_SITE_LIST_DIR, CONSENT_PHRASES_FILE, loadBuiltinSiteLists } from "./siteLists.ts";
import { WarmupSiteListStore } from "./siteListStore.ts";

export interface WarmupServiceDeps {
  db: Db;
  profiles: ProfileStore;
  profileOptions: ProfileOptionsStore;
  deviceDb: DeviceDb;
  sessions: SessionManager;
  tools: ToolDispatcher;
  proxyStore: ProxyStore;
  proxyLeases: ProxyLeaseService;
  checkProfileProxy(profileId: string): Promise<ProxyCheckResult>;
  selfTest: SelfTestStore;
  // The reason a hidden launch of the profile cannot run on this host, or null
  // when it can (agent-display spec 2.8).
  hiddenDisplayGap(profileId: string): Promise<string | null> | string | null;
  // The warmupConcurrency setting, read at each tick.
  concurrency(): number;
  clock?: WarmupClock;
  owner?: string;
  // The folder of the built-in site lists. Absent, app/core/warmup-sites.
  sitesDir?: string;
  // The solver chain of the captcha rule (captcha-solvers 2.13).
  captcha?: WarmupCaptcha;
}

export interface WarmupService {
  plans: WarmupPlanService;
  siteLists: WarmupSiteListStore;
  start(): void;
  // One tick of spec 2.3 now, as the 30 s timer runs it.
  tick(): Promise<void>;
  stop(): Promise<void>;
}

// The gates read an unknown list id as null; the store answers it with 404.
function gateSiteLists(store: WarmupSiteListStore): GateSiteLists {
  return {
    get(id) {
      try {
        return store.get(id);
      } catch (error) {
        if (error instanceof HttpError && error.statusCode === 404) return null;
        throw error;
      }
    },
    forCountry: (country) => store.forCountry(country),
  };
}

export function createWarmupService(deps: WarmupServiceDeps): WarmupService {
  const clock = deps.clock ?? systemClock;
  const owner = deps.owner ?? randomUUID();
  const planStore = new WarmupPlanStore(deps.db);
  const sessionStore = new WarmupSessionStore(deps.db);
  const events = new WarmupEventStore(deps.db);
  const sitesDir = deps.sitesDir === undefined ? BUILTIN_SITE_LIST_DIR : pathToFileURL(`${deps.sitesDir.replace(/\/+$/, "")}/`);
  const loginWalls = new WarmupLoginWallStore(deps.db);
  const siteLists = new WarmupSiteListStore(deps.db, loadBuiltinSiteLists(sitesDir), loginWalls);
  const phrases = loadWarmupPhrases(new URL(CONSENT_PHRASES_FILE, sitesDir));
  const gates: GateDeps = {
    profiles: deps.profiles,
    profileOptions: deps.profileOptions,
    deviceDb: deps.deviceDb,
    proxyStore: deps.proxyStore,
    proxyLeases: deps.proxyLeases,
    siteLists: gateSiteLists(siteLists),
    checkProfileProxy: (profileId) => deps.checkProfileProxy(profileId),
    selfTest: deps.selfTest,
    hiddenDisplayGap: (profileId) => deps.hiddenDisplayGap(profileId),
    activePlanIdForProfile: (profileId) => planStore.activePlanIdForProfile(profileId),
  };
  const runner = createSessionRunner({
    gates,
    profiles: deps.profiles,
    plans: planStore,
    sessionStore,
    events,
    loginWalls,
    sessions: deps.sessions,
    tools: deps.tools,
    clock,
    phrases: () => phrases,
    afterSession: (session, end) => plans.afterSession(session, end),
    ...(deps.captcha ? { captcha: deps.captcha } : {}),
  });
  const plans = new WarmupPlanService({ db: deps.db, gates, profiles: deps.profiles, plans: planStore, sessions: sessionStore, events, clock, running: runner });
  const scheduler = new WarmupScheduler({
    sessions: sessionStore,
    plans: planStore,
    events,
    clock,
    owner,
    concurrency: () => deps.concurrency(),
    // A profile that runs for the user or an agent defers its due session (D13).
    isProfileBusy: (profileId) => deps.sessions.get(profileId) !== undefined && !runner.isRunning(profileId),
    runSession: (session) => runner.run(session),
  });

  return {
    plans,
    siteLists,
    start() {
      scheduler.start();
      scheduler.tick().catch((error: unknown) => {
        console.error(`the first warm-up tick of core ${owner} failed:`, error);
      });
    },
    tick: () => scheduler.tick(),
    // The engines are children of this core, so their sessions end with it.
    async stop() {
      scheduler.stop();
      await runner.interruptAll();
      await scheduler.whenIdle();
    },
  };
}
