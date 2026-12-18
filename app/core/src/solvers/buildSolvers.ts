// Wire captcha solving into a core (captcha-solvers spec 2.3, 2.9, 3.1): the
// stores, the 30-day prune of solver_events, Built-in, one token link per
// registry entry, the puzzle links, the service and the watchers. Both links of
// a service share one ServiceState (puzzle mode spec D9). A test passes its own
// registry entries and HTTP client to reach a fake provider.

import { PROVIDER_IDS, type ProviderId, type ProxyConfig, type SolverMode, type TabId } from "@antidetect/contracts";
import type { Db } from "@antidetect/profiles";
import type { KeychainStore } from "@antidetect/proxy";
import type { SessionManager } from "../sessionManager.ts";
import type { WarmupClock } from "../warmup/clock.ts";
import { detectChallenges, scanChallenges } from "./detect/detector.ts";
import type { PostJson } from "./providers/postJson.ts";
import { createProviderSolver } from "./providers/providerSolver.ts";
import { PROVIDER_REGISTRY, type CreateTaskProvider } from "./providers/registry.ts";
import { createPuzzleSolvers } from "./puzzle/puzzleSolvers.ts";
import { createServiceState, type ServiceState } from "./serviceState.ts";
import { createBuiltinSolver } from "./solve/builtin.ts";
import { answerDelivery } from "./solve/delivery.ts";
import { SolverEventsStore } from "./solverEventsStore.ts";
import { SolverKeys } from "./solverKeys.ts";
import { consoleSolverLog, createSolverService, type ProviderLink, type SolverRuntime } from "./solverService.ts";
import { SolverSettingsStore } from "./solverSettingsStore.ts";
import type { SolverLog } from "./types.ts";
import { createWatcherManager, type WatcherManager } from "./watcher.ts";

export interface SolverWiring {
  db: Db;
  keychain: KeychainStore;
  sessions: Pick<SessionManager, "get" | "listActive">;
  lane<T>(profileId: string, tabId: TabId, task: () => Promise<T>): Promise<T>;
  modeOf(profileId: string): Promise<SolverMode> | SolverMode;
  isSyncFollower(profileId: string): boolean;
  // The upstream of the proxy rule that carries the page of a tab (tab-and-domain-proxy D13).
  routedUpstream?(profileId: string, tabId: TabId): Promise<ProxyConfig | null | undefined>;
  now(): Date;
  providerEntries?: readonly CreateTaskProvider[];
  http?: PostJson;
  log?: SolverLog;
  clock?: WarmupClock;
  random?: () => number;
}

export interface Solvers {
  service: SolverRuntime;
  watchers: WatcherManager;
}

function stateOf(states: ReadonlyMap<ProviderId, ServiceState>, id: ProviderId): ServiceState {
  const state = states.get(id);
  if (!state) throw new Error(`no service state for captcha provider ${id}`);
  return state;
}

export function buildSolvers(wiring: SolverWiring): Solvers {
  const log = wiring.log ?? consoleSolverLog;
  const events = new SolverEventsStore(wiring.db);
  events.pruneAtStartup(wiring.now());
  const keys = new SolverKeys(wiring.keychain);
  const entries = wiring.providerEntries ?? PROVIDER_REGISTRY;
  const states = new Map<ProviderId, ServiceState>(PROVIDER_IDS.map((id) => [id, createServiceState(id)]));
  const http = wiring.http ? { http: wiring.http } : {};
  const providers: ProviderLink[] = [
    ...entries.map((entry) =>
      createProviderSolver({ entry, readKey: () => keys.get(entry.id), state: stateOf(states, entry.id), delivery: answerDelivery, ...http }),
    ),
    ...createPuzzleSolvers({ readKey: (id) => keys.get(id), states, entries, ...http }),
  ];
  const service = createSolverService({
    settings: new SolverSettingsStore(wiring.db),
    keys,
    events,
    builtin: createBuiltinSolver(),
    providers,
    detect: detectChallenges,
    scan: scanChallenges,
    sessions: wiring.sessions,
    lane: wiring.lane,
    modeOf: wiring.modeOf,
    ...(wiring.routedUpstream ? { routedUpstream: wiring.routedUpstream } : {}),
    log,
    ...(wiring.clock ? { clock: wiring.clock } : {}),
    ...(wiring.random ? { random: wiring.random } : {}),
  });
  const watchers = createWatcherManager({ sessions: wiring.sessions, runtime: service, detect: detectChallenges, isSyncFollower: wiring.isSyncFollower, log });
  service.setEndpointGaps(() => watchers.noEndpointProfileIds());
  // A settings change starts or stops watchers at once (2.3).
  service.onSettingsChanged(() => {
    watchers.tick().catch((error: unknown) => log.warn(`captcha watcher tick after a settings change failed: ${String(error)}`));
  });
  return { service, watchers };
}
