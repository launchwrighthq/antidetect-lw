// The solver surface of the routes, the MCP tools, the watcher and the warm-up
// (captcha-solvers spec 2.5, 2.11 to 2.13). It holds the settings, keys and
// events stores, the chain over Built-in and the provider links, and the tab runs.
// A service can have a token link and a puzzle link; both share its key, Test,
// balance and unavailable mark (puzzle mode spec D9). The last balance of each
// service is a process cache that a Test refills.

import {
  SOLVABLE_KINDS,
  SOLVER_LABELS,
  solverEntryKey,
  solvingOnFor,
  type ProviderId,
  type ProxyConfig,
  type SolveCaptchaResult,
  type SolverBalance,
  type SolverChainEntry,
  type SolverEntryRef,
  type SolverEventsResponse,
  type SolverId,
  type SolverMode,
  type SolverSettings,
  type SolversResponse,
  type SolverTestResponse,
  type SolverView,
  type TabId,
} from "@antidetect/contracts";
import { badRequest, conflict } from "../errors.ts";
import type { LaunchedSession, SessionManager } from "../sessionManager.ts";
import { systemClock, type WarmupClock } from "../warmup/clock.ts";
import { createSolverChain } from "./chain.ts";
import { launchProxyOf } from "./launchProxy.ts";
import { ProviderError } from "./providers/providerErrors.ts";
import { createSolverRuns, type RunPolicy } from "./solverRuns.ts";
import { localDayStart, type SolverEventsStore } from "./solverEventsStore.ts";
import { isProviderId, type SolverKeys } from "./solverKeys.ts";
import type { SolverSettingsStore } from "./solverSettingsStore.ts";
import type { Challenge, CoveredChallenge, DetectFn, Solver, SolverContext, SolverLog, SolverService } from "./types.ts";

// A provider link of the chain with the Test call and the 2.5 mark of its service.
// testBalance answers null when the key works and the vendor has no balance call.
export interface ProviderLink extends Solver {
  testBalance(signal?: AbortSignal): Promise<SolverBalance | null>;
  unavailableCode(): string | null;
}

export interface SolverServiceDeps {
  settings: SolverSettingsStore;
  keys: SolverKeys;
  events: SolverEventsStore;
  builtin: Solver;
  providers: readonly ProviderLink[];
  detect: DetectFn;
  // The detector of state(), which also reads a tab with no candidate. Absent, detect.
  scan?: DetectFn;
  sessions: Pick<SessionManager, "get">;
  // The tab input lane of the tool dispatcher (D9).
  lane<T>(profileId: string, tabId: TabId, task: () => Promise<T>): Promise<T>;
  modeOf(profileId: string): Promise<SolverMode> | SolverMode;
  // The upstream of the proxy rule that carries the page of a tab (tab-and-domain-proxy D13):
  // null for a rule with a lease, undefined for the launch proxy. Absent, no rule exists.
  routedUpstream?(profileId: string, tabId: TabId): Promise<ProxyConfig | null | undefined>;
  clock?: WarmupClock;
  random?: () => number;
  log?: SolverLog;
}

export interface SolverRuntime extends SolverService {
  // The profile's mode against the master switch (D1).
  solvingOn(profileId: string): Promise<boolean>;
  // The watcher's run of one challenge with the delay and the page pause;
  // null while another run holds the tab.
  startAutomatic(session: LaunchedSession, challenge: Challenge, signal: AbortSignal): Promise<SolveCaptchaResult> | null;
  // The warm-up's run on the default tab (D11), with the delay and the page pause.
  solveForWarmup(profileId: string, timeoutMs: number): Promise<SolveCaptchaResult>;
  onSettingsChanged(listener: (settings: SolverSettings) => void): void;
  // The running profiles that lack the automation endpoint, for view().
  setEndpointGaps(read: () => string[]): void;
}

export const consoleSolverLog: SolverLog = {
  info: (message) => console.info(`solvers: ${message}`),
  warn: (message) => console.warn(`solvers: ${message}`),
};

const AGENT_POLICY: RunPolicy = { delay: false, respectPause: false };
const AUTOMATIC_POLICY: RunPolicy = { delay: true, respectPause: true };

function noChallenge(errorCode: string): SolveCaptchaResult {
  return { outcome: "gone", kind: null, solverId: null, mode: null, attempts: 0, errorCode };
}

// The ids of the entries, each once, in chain order.
function idsOf(entries: readonly SolverEntryRef[]): SolverId[] {
  return [...new Set(entries.map((entry) => entry.id))];
}

function checkTimeout(timeoutMs: number): void {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw badRequest(`timeoutMs must be a positive number of milliseconds, got ${String(timeoutMs)}`);
}

export function createSolverService(deps: SolverServiceDeps): SolverRuntime {
  const clock = deps.clock ?? systemClock;
  const random = deps.random ?? Math.random;
  const log = deps.log ?? consoleSolverLog;
  const links = new Map<string, ProviderLink>(deps.providers.map((link) => [solverEntryKey(link), link]));
  const balances = new Map<ProviderId, SolverBalance>();
  const listeners: Array<(settings: SolverSettings) => void> = [];
  let endpointGaps: () => string[] = () => [];
  const paidTriesToday = (): number => deps.events.paidTriesSince(localDayStart(clock.now()));
  const chain = createSolverChain({ solvers: [deps.builtin, ...deps.providers], events: deps.events, paidTriesToday });
  const runs = createSolverRuns({ chain, detect: deps.detect, lane: deps.lane });

  // A covered challenge first, then a solvable kind: a page with an hCaptcha and a
  // Turnstile solves the Turnstile while no vision solver has a key.
  async function pickChallenge(challenges: readonly Challenge[], ctx: SolverContext): Promise<Challenge | undefined> {
    for (const challenge of challenges) {
      if ((await chain.coverage(challenge, ctx)).length > 0) return challenge;
    }
    return challenges.find((challenge) => SOLVABLE_KINDS.includes(challenge.kind)) ?? challenges[0];
  }

  function requireSession(profileId: string): LaunchedSession {
    const session = deps.sessions.get(profileId);
    if (!session) throw conflict(`profile ${profileId} is not running; launch it before a captcha call`, { code: "not_running" });
    return session;
  }

  // The link that answers the Test of a service: the token link, else the puzzle link.
  function serviceLink(id: SolverId): ProviderLink | undefined {
    return links.get(solverEntryKey({ id, mode: "token" })) ?? links.get(solverEntryKey({ id, mode: "puzzle" }));
  }

  function requireProvider(id: ProviderId): ProviderLink {
    const link = isProviderId(id) ? serviceLink(id) : undefined;
    if (!link) throw badRequest(`no captcha provider ${JSON.stringify(id)}`);
    return link;
  }

  async function contextFor(session: LaunchedSession, tabId: TabId, signal: AbortSignal): Promise<SolverContext> {
    const { proxy, userAgent } = launchProxyOf(session, await deps.routedUpstream?.(session.profileId, tabId));
    const settings = deps.settings.read();
    return { automation: session.automation, tabId, profileId: session.profileId, signal, clock, random, proxy, userAgent, settings, log };
  }

  // Detect on the tab and run the first challenge, or join the run in flight.
  function solveOnTab(session: LaunchedSession, tabId: TabId, timeoutMs: number, policy: RunPolicy): Promise<SolveCaptchaResult> {
    const joined = runs.inFlight(session.profileId, tabId);
    if (joined) return joined;
    const signal = AbortSignal.timeout(timeoutMs);
    return runs.claim(session.profileId, tabId, async () => {
      const ctx = await contextFor(session, tabId, signal);
      let challenge: Challenge | undefined;
      try {
        challenge = await pickChallenge(await deps.detect(ctx), ctx);
        if (!challenge) return noChallenge("no_challenge");
        return await runs.solve(ctx, challenge, policy);
      } catch (error) {
        if (!signal.aborted) throw error;
        return { outcome: "failed", kind: challenge?.kind ?? null, solverId: null, mode: null, attempts: 0, errorCode: "timeout" };
      }
    });
  }

  // One view per chain entry. The key, the balance and the unavailable mark come from the service (D9).
  function entryView({ id, mode, enabled }: SolverChainEntry, keySet: ReadonlyMap<ProviderId, boolean>): SolverView {
    const solver = id === "builtin" ? deps.builtin : links.get(solverEntryKey({ id, mode }));
    const service = id === "builtin" ? undefined : id;
    return {
      id,
      mode,
      label: SOLVER_LABELS[id],
      paid: solver?.paid ?? service !== undefined,
      kinds: solver ? [...solver.kinds] : [],
      enabled,
      keySet: service ? (keySet.get(service) ?? false) : false,
      lastBalance: service ? (balances.get(service) ?? null) : null,
      unavailable: service ? (serviceLink(service)?.unavailableCode() ?? null) : null,
    };
  }

  async function testProvider(id: ProviderId): Promise<SolverTestResponse> {
    const link = requireProvider(id);
    try {
      const balance = await link.testBalance();
      if (balance === null) balances.delete(id);
      else balances.set(id, balance);
      return { ok: true, balance };
    } catch (error) {
      if (!(error instanceof ProviderError)) throw error;
      return { ok: false, errorCode: error.code, message: error.message };
    }
  }

  async function state(profileId: string, tabId: TabId): Promise<CoveredChallenge[]> {
    const ctx = await contextFor(requireSession(profileId), tabId, new AbortController().signal);
    const challenges = await (deps.scan ?? deps.detect)(ctx);
    const covered: CoveredChallenge[] = [];
    for (const challenge of challenges) {
      const covering = await chain.coverage(challenge, ctx);
      covered.push({ ...challenge, coveredBy: idsOf(covering), covering });
    }
    return covered;
  }

  function events(limit: number, profileId?: string): SolverEventsResponse {
    if (!Number.isInteger(limit) || limit < 1) throw badRequest(`limit must be a positive whole number, got ${String(limit)}`);
    const settings = deps.settings.read();
    return {
      events: deps.events.newest(limit, profileId),
      today: deps.events.dayCounts(localDayStart(clock.now()), settings.paidSolvesPerDay),
    };
  }

  return {
    getSettings: () => deps.settings.read(),
    updateSettings(patch) {
      const settings = deps.settings.update(patch);
      for (const listener of listeners) listener(settings);
      return settings;
    },
    async view(): Promise<SolversResponse> {
      const keySet = new Map((await deps.keys.list()).map((row) => [row.id, row.set]));
      const settings = deps.settings.read();
      return { settings, solvers: settings.chain.map((entry) => entryView(entry, keySet)), noEndpointProfileIds: endpointGaps() };
    },
    state,
    async solveNow(profileId, tabId, timeoutMs) {
      checkTimeout(timeoutMs);
      return solveOnTab(requireSession(profileId), tabId, timeoutMs, AGENT_POLICY);
    },
    events,
    testProvider,
    async setKey(id, value) {
      requireProvider(id);
      await deps.keys.set(id, value);
      balances.delete(id);
    },
    async removeKey(id) {
      requireProvider(id);
      await deps.keys.remove(id);
      balances.delete(id);
    },
    keyState: () => deps.keys.list(),
    async solvingOn(profileId) {
      return solvingOnFor(await deps.modeOf(profileId), deps.settings.read());
    },
    startAutomatic(session, challenge, signal) {
      if (runs.inFlight(session.profileId, challenge.tabId)) return null;
      return runs.claim(session.profileId, challenge.tabId, async () =>
        runs.solve(await contextFor(session, challenge.tabId, signal), challenge, AUTOMATIC_POLICY),
      );
    },
    async solveForWarmup(profileId, timeoutMs) {
      checkTimeout(timeoutMs);
      const session = requireSession(profileId);
      const tabs = await session.automation.listTabs();
      const tab = tabs.find((candidate) => candidate.default) ?? tabs[0];
      if (!tab) return noChallenge("no_tab");
      return solveOnTab(session, tab.id, timeoutMs, AUTOMATIC_POLICY);
    },
    onSettingsChanged(listener) {
      listeners.push(listener);
    },
    setEndpointGaps(read) {
      endpointGaps = read;
    },
  };
}
