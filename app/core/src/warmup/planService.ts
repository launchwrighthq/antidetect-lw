// The warm-up plans of profile-warmup spec 2.14: check, create, read, pause,
// resume and stop, the event log, the tile summary (2.12) and the user-wins
// hooks (D13, R6). Plan creation is all or nothing (2.8).

import type { Db, ProfileStore } from "@antidetect/profiles";
import {
  validateWarmupPlan,
  type ProfileWarmupSummary,
  type WarmupEventPage,
  type WarmupPlan,
  type WarmupPlanDetail,
  type WarmupPlanState,
  type WarmupSession,
  type WarmupVerdict,
} from "@antidetect/contracts";
import { badRequest, notFound, unprocessable } from "../errors.ts";
import type { WarmupClock } from "./clock.ts";
import type { EventPageQuery, WarmupEventStore } from "./eventStore.ts";
import { checkGates, type GateDeps } from "./gates.ts";
import { readProfileContext } from "./profileContext.ts";
import { onLastSessionDone } from "./profileStatus.ts";
import { newWarmupPlanId, type WarmupPlanRow, type WarmupPlanStore } from "./planStore.ts";
import { planSessions } from "./schedule.ts";
import { FINAL_SESSION_STATES, type NewSessionRow, type SessionFinish, type WarmupSessionStore } from "./sessionStore.ts";

// The running sessions of this core, from the session runner.
export interface RunningSessions {
  isRunning(profileId: string): boolean;
  endForUser(profileId: string): Promise<void>;
}

export interface WarmupPlanServiceDeps {
  db: Db;
  gates: GateDeps;
  profiles: Pick<ProfileStore, "get" | "update">;
  plans: WarmupPlanStore;
  sessions: WarmupSessionStore;
  events: WarmupEventStore;
  clock: WarmupClock;
  running: RunningSessions;
}

const FINAL: ReadonlySet<string> = new Set(FINAL_SESSION_STATES);

function isFinal(session: WarmupSession): boolean {
  return FINAL.has(session.state);
}

function summaryState(sessions: WarmupSession[]): ProfileWarmupSummary["state"] {
  if (sessions.some((session) => session.state === "claimed" || session.state === "running")) return "running";
  if (sessions.some((session) => session.state === "paused")) return "paused";
  return sessions.every(isFinal) ? "done" : "scheduled";
}

export class WarmupPlanService {
  constructor(private readonly deps: WarmupPlanServiceDeps) {}

  async check(body: unknown): Promise<{ profiles: WarmupVerdict[] }> {
    const plan = this.validate(body);
    const profiles: WarmupVerdict[] = [];
    for (const profileId of plan.profileIds) profiles.push(await checkGates(this.deps.gates, profileId, plan, "create"));
    return { profiles };
  }

  async create(body: unknown): Promise<WarmupPlan> {
    const plan = this.validate(body);
    const { profiles } = await this.check(body);
    if (profiles.some((verdict) => !verdict.ok)) {
      const refused = profiles.filter((verdict) => !verdict.ok).map((verdict) => verdict.profileId);
      throw unprocessable(`warm-up refuses ${refused.length} profile(s): ${refused.join(", ")}`, { code: "profiles_refused", fields: { profiles } });
    }
    const now = this.deps.clock.now();
    const row: WarmupPlanRow = {
      id: newWarmupPlanId(),
      createdAt: now.toISOString(),
      state: "active",
      settings: plan.settings,
      siteListIds: plan.siteListIds,
      profileIds: plan.profileIds,
    };
    const sessionRows: NewSessionRow[] = [];
    for (const profileId of plan.profileIds) {
      const { timeZone } = await readProfileContext(this.deps.gates, profileId);
      sessionRows.push(...planSessions({ planId: row.id, profileId, timeZone, settings: plan.settings, now }));
    }
    this.deps.db.transaction(() => {
      this.deps.plans.insert(row);
      this.deps.sessions.insertMany(sessionRows);
    })();
    return this.toPlan(row);
  }

  list(): WarmupPlan[] {
    return this.deps.plans.list().map((row) => this.toPlan(row));
  }

  get(id: string): WarmupPlanDetail {
    return { ...this.toPlan(this.requirePlan(id)), sessions: this.deps.sessions.forPlan(id) };
  }

  // A running session ends at its budget; the profile's later sessions wait.
  pause(id: string, profileId?: string): WarmupPlanDetail {
    for (const target of this.targets(id, profileId)) this.deps.sessions.pauseProfile(id, target);
    return this.get(id);
  }

  resume(id: string, profileId?: string): WarmupPlanDetail {
    for (const target of this.targets(id, profileId)) this.deps.sessions.resumeProfile(id, target, this.deps.clock.now());
    this.settle(id, "done");
    return this.get(id);
  }

  async stop(id: string, profileId?: string): Promise<WarmupPlanDetail> {
    const targets = this.targets(id, profileId);
    const running = this.deps.sessions.forPlan(id).filter((session) => session.state === "running" || session.state === "claimed");
    // stopPending makes a running row final too, so the plan settles before its runner ends.
    // One transaction: the tick of another core settles a plan of final rows to done.
    this.deps.db.transaction(() => {
      this.deps.sessions.stopPending(id, profileId ?? null, "stopped_by_user");
      this.settle(id, "stopped");
    })();
    for (const session of running) if (targets.includes(session.profileId)) await this.deps.running.endForUser(session.profileId);
    return this.get(id);
  }

  events(id: string, query: EventPageQuery): WarmupEventPage {
    this.requirePlan(id);
    try {
      return this.deps.events.page(id, query);
    } catch (error) {
      if (error instanceof RangeError) throw badRequest(error.message);
      throw error;
    }
  }

  screenshot(eventId: string): Buffer {
    const png = this.deps.events.screenshot(eventId);
    if (!png) throw notFound(`warm-up event ${eventId} has no screenshot`);
    return png;
  }

  // The newest plan of the profile; null when it has none or the user stopped it.
  summaryFor(profileId: string): ProfileWarmupSummary | null {
    const all = this.deps.sessions.forProfile(profileId);
    const planId = this.deps.plans.activePlanIdForProfile(profileId) ?? all.at(-1)?.planId;
    const plan = planId === undefined ? null : this.deps.plans.get(planId);
    if (!plan || plan.state === "stopped") return null;
    const sessions = all.filter((session) => session.planId === plan.id);
    const next = sessions.filter((session) => session.state === "due").sort((a, b) => a.dueAt.localeCompare(b.dueAt))[0];
    return {
      planId: plan.id,
      state: summaryState(sessions),
      done: sessions.filter((session) => session.state === "done").length,
      total: sessions.length,
      nextAt: next?.dueAt ?? null,
    };
  }

  isWarmupSession(profileId: string): boolean {
    return this.deps.running.isRunning(profileId);
  }

  // D13: Stop or Show by the user ends the session with stopped_by_user first.
  endForUser(profileId: string): Promise<void> {
    return this.deps.running.endForUser(profileId);
  }

  // R6: a profile in the trash or deleted ends its session and its plan rows.
  async onProfileRemoved(profileId: string): Promise<void> {
    await this.deps.running.endForUser(profileId);
    const planIds = new Set(this.deps.sessions.forProfile(profileId).filter((session) => !isFinal(session)).map((session) => session.planId));
    for (const planId of planIds) {
      this.deps.sessions.stopPending(planId, profileId, "stopped_by_user");
      this.settle(planId, "done");
    }
  }

  // The session runner calls this after it finished a session row.
  async afterSession(session: WarmupSession, end: SessionFinish): Promise<void> {
    const { sessions, profiles } = this.deps;
    if (end.stopReason === "captcha") sessions.pauseProfile(session.planId, session.profileId);
    const rest = sessions.forPlan(session.planId).filter((row) => row.profileId === session.profileId && !isFinal(row));
    if (end.state === "done" && rest.length === 0) await onLastSessionDone(profiles, session.profileId);
    this.settle(session.planId, "done");
  }

  // An active plan whose sessions are all final becomes done, or stopped after a stop.
  private settle(planId: string, finalState: Exclude<WarmupPlanState, "active">): void {
    const plan = this.deps.plans.get(planId);
    if (!plan || plan.state !== "active") return;
    if (this.deps.sessions.forPlan(planId).every(isFinal)) this.deps.plans.setState(planId, finalState);
  }

  private validate(body: unknown): { profileIds: string[]; siteListIds: string[]; settings: WarmupPlanRow["settings"] } {
    const result = validateWarmupPlan(body);
    if (!result.ok) throw unprocessable(result.message, { code: "invalid_plan", fields: { field: result.field } });
    return result;
  }

  private requirePlan(id: string): WarmupPlanRow {
    const plan = this.deps.plans.get(id);
    if (!plan) throw notFound(`no warm-up plan ${id}`);
    return plan;
  }

  private targets(id: string, profileId: string | undefined): string[] {
    const plan = this.requirePlan(id);
    if (profileId === undefined) return plan.profileIds;
    if (!plan.profileIds.includes(profileId)) throw notFound(`profile ${profileId} is not in warm-up plan ${id}`);
    return [profileId];
  }

  private toPlan(row: WarmupPlanRow): WarmupPlan {
    return { ...row, progress: this.deps.sessions.progress(row.id) };
  }
}
