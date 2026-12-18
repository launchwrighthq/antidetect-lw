// One warm-up session, the five steps of profile-warmup spec 2.2: gates, the
// launch through SessionManager, the dialog policy, the browsing loop, then
// the cookie count, the session row and the stop through the engine close.
// Every tool call goes through the shared ToolDispatcher with the profile id,
// as CoreApi.runTool does, and the robot reads no automation option (D1).

import { toolResultJson, type ToolDispatcher } from "@antidetect/mcp";
import type { ProfileStore } from "@antidetect/profiles";
import type { SolveCaptchaResult, WarmupGateCode, WarmupPhrases, WarmupPlanSettings, WarmupSession, WarmupSiteList, WarmupStopReason } from "@antidetect/contracts";
import { HttpError } from "../errors.ts";
import type { SessionManager } from "../sessionManager.ts";
import { runBrowsingLoop, type BrowsingInput, type BrowsingOutcome, type RobotEvent } from "./browsingLoop.ts";
import type { WarmupClock } from "./clock.ts";
import type { WarmupEventStore } from "./eventStore.ts";
import type { WarmupLoginWallStore } from "./loginWallStore.ts";
import { checkGates, isLeasedProxy, leaseExitVerdict, type GateDeps } from "./gates.ts";
import type { WarmupPlanRow } from "./planStore.ts";
import { readProfileContext, storedLeaseCountry, type WarmupProfileContext } from "./profileContext.ts";
import { onFirstSessionStart } from "./profileStatus.ts";
import { createRobotTools, type RobotTools } from "./robotTools.ts";
import { createSeededRandom, warmupSeed } from "./seededRandom.ts";
import type { SessionFinish, WarmupSessionStore } from "./sessionStore.ts";
import { builtinSiteListId, GLOBAL_COUNTRY } from "./siteLists.ts";

export interface SessionRunnerDeps {
  gates: GateDeps;
  profiles: Pick<ProfileStore, "get" | "update">;
  plans: { get(id: string): WarmupPlanRow | null };
  sessionStore: Pick<WarmupSessionStore, "finish" | "interrupt" | "visitedUrls">;
  events: Pick<WarmupEventStore, "append">;
  loginWalls: Pick<WarmupLoginWallStore, "recordSession">;
  sessions: Pick<SessionManager, "launch" | "stop">;
  tools: Pick<ToolDispatcher, "run">;
  clock: WarmupClock;
  phrases: () => WarmupPhrases;
  // Absent, the browsing loop of browsingLoop.ts runs.
  browse?: (input: BrowsingInput) => Promise<BrowsingOutcome>;
  // Runs after the session row is final and before the engine stops.
  afterSession?: (session: WarmupSession, end: SessionFinish) => Promise<void>;
  // The solver chain of the captcha rule (captcha-solvers 2.13). Absent, every captcha stops the session.
  captcha?: WarmupCaptcha;
}

export interface WarmupCaptcha {
  // The profile's solver mode against the master switch, read at each captcha.
  solvingOn(profileId: string): Promise<boolean>;
  solve(profileId: string): Promise<SolveCaptchaResult>;
}

export interface SessionRunner {
  run(session: WarmupSession): Promise<void>;
  isRunning(profileId: string): boolean;
  // Ends the running session with stopped_by_user and resolves after the engine stopped.
  endForUser(profileId: string): Promise<void>;
  // Core shutdown: each running session goes back to due, or missed (spec 2.3 step 2).
  interruptAll(): Promise<void>;
}

// The abort reason of a core shutdown; any other abort is the user's.
const CORE_STOPPING = "core_stopping";

interface Running {
  controller: AbortController;
  done: Promise<void>;
}

interface Ending {
  state: SessionFinish["state"];
  reason: WarmupStopReason | null;
  spentMs: number;
  pages: number;
  hosts: string[];
  cookieCount: number | null;
}

function notStarted(): Pick<Ending, "spentMs" | "pages" | "hosts" | "cookieCount"> {
  return { spentMs: 0, pages: 0, hosts: [], cookieCount: null };
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// solved goes on, and so does a challenge that left the page during the
// delay. failed, no-solver, skipped and a challenge the detector cannot see stop.
function captchaRule(captcha: WarmupCaptcha | undefined, profileId: string): BrowsingInput["solveCaptcha"] {
  if (!captcha) return undefined;
  return async () => {
    if (!(await captcha.solvingOn(profileId))) return false;
    const result = await captcha.solve(profileId);
    return result.outcome === "solved" || (result.outcome === "gone" && result.errorCode === null);
  };
}

function gateEnd(code: WarmupGateCode): SessionFinish["state"] {
  return code === "geo_mismatch" ? "stopped" : "failed";
}

// A launch that refuses the hidden display or gets no working lease (2.9, 2.10).
function launchFailure(error: unknown): WarmupStopReason | null {
  if (!(error instanceof HttpError)) return null;
  if (error.code === "display_unavailable") return "display_unavailable";
  return error.statusCode === 502 ? "proxy_failed" : null;
}

function themed(list: WarmupSiteList, settings: WarmupPlanSettings): WarmupSiteList {
  return { ...list, sites: list.sites.filter((site) => settings.themes.includes(site.theme)) };
}

// The built-in list of the locale country plus the plan's lists of that
// country; the global list when the plan keeps it on (2.4).
export function sessionLists(deps: Pick<GateDeps, "siteLists">, settings: WarmupPlanSettings, country: string | null): Pick<BrowsingInput, "lists" | "globalList"> {
  const picked = settings.siteListIds.map((id) => deps.siteLists.get(id)).filter((list): list is WarmupSiteList => list !== null);
  const own = [(country === null ? null : deps.siteLists.get(builtinSiteListId(country))), ...picked].filter((list): list is WarmupSiteList => list !== null && list.country === country);
  const unique = [...new Map(own.map((list) => [list.id, list])).values()];
  const wantsGlobal = settings.global || picked.some((list) => list.country === GLOBAL_COUNTRY);
  const global = wantsGlobal ? deps.siteLists.get(builtinSiteListId(GLOBAL_COUNTRY)) : null;
  return {
    lists: unique.map((list) => themed(list, settings)).filter((list) => list.sites.length > 0),
    globalList: global ? themed(global, settings) : null,
  };
}

export function createSessionRunner(deps: SessionRunnerDeps): SessionRunner {
  // The engine of a session is a child process of the core that claimed it, so
  // only this process can end it: the map is process-local by design.
  const running = new Map<string, Running>();
  const browse = deps.browse ?? runBrowsingLoop;

  async function finish(session: WarmupSession, ending: Ending, record: (event: RobotEvent) => void, signal: AbortSignal): Promise<void> {
    if (signal.aborted && signal.reason === CORE_STOPPING) {
      record({ kind: "session_end", detail: "interrupted: the core stopped" });
      deps.sessionStore.interrupt(session.id, { spentMs: ending.spentMs, pages: ending.pages, hosts: ending.hosts, cookieCount: ending.cookieCount, endedAt: deps.clock.now().toISOString() }, deps.clock.now());
      return;
    }
    const end: SessionFinish = {
      state: ending.state,
      stopReason: ending.reason,
      spentMs: ending.spentMs,
      pages: ending.pages,
      hosts: ending.hosts,
      cookieCount: ending.cookieCount,
      endedAt: deps.clock.now().toISOString(),
    };
    record({ kind: "session_end", detail: ending.reason === null ? ending.state : `${ending.state} ${ending.reason}` });
    deps.sessionStore.finish(session.id, end);
    await deps.afterSession?.(session, end);
  }

  function refuse(session: WarmupSession, record: (event: RobotEvent) => void, reason: WarmupStopReason | null, state: SessionFinish["state"], message: string, signal: AbortSignal): Promise<void> {
    record({ kind: "stop", detail: `${reason ?? "error"}: ${message}` });
    return finish(session, { state, reason, ...notStarted() }, record, signal);
  }

  async function cookieCount(robot: RobotTools, profileId: string): Promise<number | null> {
    try {
      return await robot.cookieCount();
    } catch (error) {
      console.error(`warm-up cookie count of profile ${profileId} failed: ${messageOf(error)}`);
      return null;
    }
  }

  async function browseLaunched(session: WarmupSession, plan: WarmupPlanRow, signal: AbortSignal, record: (event: RobotEvent) => void): Promise<Ending> {
    const { profileId } = session;
    await onFirstSessionStart(deps.profiles, profileId);
    const ctx: WarmupProfileContext = await readProfileContext(deps.gates, profileId);
    if (isLeasedProxy(ctx)) {
      const verdict = leaseExitVerdict(ctx, ctx.proxy.storedLeaseCountry);
      if (!verdict.ok) {
        record({ kind: "stop", detail: `geo_mismatch: ${verdict.message ?? ""}` });
        return { state: "stopped", reason: "geo_mismatch", ...notStarted() };
      }
    }
    const robot = createRobotTools(async (name, args) => toolResultJson(await deps.tools.run(name, { ...args, profile: profileId })));
    await robot.dismissDialogs();
    const exitMoved = async (): Promise<boolean> => {
      if (!isLeasedProxy(ctx)) return false;
      const country = storedLeaseCountry(deps.gates, profileId);
      return country !== null && country !== ctx.localeCountry;
    };
    const outcome = await browse({
      tools: robot,
      random: createSeededRandom(warmupSeed(session.planId, profileId, session.day)),
      clock: deps.clock,
      budgetMs: session.budgetMs,
      ...sessionLists(deps.gates, plan.settings, ctx.localeCountry),
      returnUrls: deps.sessionStore.visitedUrls(profileId),
      options: { search: plan.settings.search, video: plan.settings.video, cookieBanners: plan.settings.cookieBanners },
      language: ctx.language,
      touch: ctx.touch,
      phrases: deps.phrases(),
      record,
      exitMoved,
      solveCaptcha: captchaRule(deps.captcha, profileId),
      signal,
    });
    deps.loginWalls.recordSession(outcome.loginWalls, deps.clock.now().toISOString());
    return { state: outcome.end, reason: outcome.reason, spentMs: outcome.spentMs, pages: outcome.pages, hosts: outcome.hosts, cookieCount: await cookieCount(robot, profileId) };
  }

  async function runSteps(session: WarmupSession, signal: AbortSignal): Promise<void> {
    const { profileId } = session;
    const record = (event: RobotEvent): void => {
      deps.events.append({ ...event, planId: session.planId, sessionId: session.id, profileId, at: deps.clock.now().toISOString() });
    };
    const plan = deps.plans.get(session.planId);
    if (!plan) throw new Error(`warm-up session ${session.id} names plan ${session.planId}, which does not exist`);
    record({ kind: "session_start", detail: `day ${session.day}` });
    const verdict = await checkGates(deps.gates, profileId, plan, "session");
    if (!verdict.ok && verdict.code) return refuse(session, record, verdict.code, gateEnd(verdict.code), verdict.message ?? verdict.code, signal);
    if (signal.aborted) return refuse(session, record, "stopped_by_user", "stopped", "the session ended before its launch", signal);
    try {
      await deps.sessions.launch(profileId, { display: plan.settings.display });
    } catch (error) {
      return refuse(session, record, launchFailure(error), "failed", messageOf(error), signal);
    }
    let ended = false;
    try {
      const ending = await browseLaunched(session, plan, signal, record);
      ended = true;
      await finish(session, ending, record, signal);
    } catch (error) {
      if (!ended) await refuse(session, record, null, "failed", messageOf(error), signal);
      throw error;
    } finally {
      await deps.sessions.stop(profileId);
    }
  }

  return {
    async run(session) {
      if (running.has(session.profileId)) throw new Error(`profile ${session.profileId} already runs a warm-up session on this core`);
      const controller = new AbortController();
      let release: () => void = () => undefined;
      const done = new Promise<void>((resolve) => {
        release = resolve;
      });
      running.set(session.profileId, { controller, done });
      try {
        await runSteps(session, controller.signal);
      } finally {
        running.delete(session.profileId);
        release();
      }
    },
    isRunning: (profileId) => running.has(profileId),
    async endForUser(profileId) {
      const entry = running.get(profileId);
      if (!entry) return;
      entry.controller.abort();
      await entry.done;
    },
    async interruptAll() {
      const entries = [...running.values()];
      for (const entry of entries) entry.controller.abort(CORE_STOPPING);
      await Promise.all(entries.map((entry) => entry.done));
    },
  };
}
