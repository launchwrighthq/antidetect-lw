// The warm-up tick (spec 2.3, D2, D10, D13). Each tick renews this core's
// claims, recovers the sessions of a dead core, misses the sessions whose
// window ended, settles the plans with no session left, claims due sessions up
// to the free slots and prunes old events.

import type { WarmupSession } from "@antidetect/contracts";
import type { WarmupClock } from "./clock.ts";
import type { WarmupEventStore } from "./eventStore.ts";
import type { WarmupPlanStore } from "./planStore.ts";
import type { WarmupSessionStore } from "./sessionStore.ts";

export const TICK_MS = 30_000;
export const CLAIM_MS = 90_000;
export const EVENT_RETENTION_DAYS = 30;
const DAY_MS = 86_400_000;
// Due rows read per tick: enough to step past the sessions of busy profiles.
const DUE_SCAN = 50;

export interface WarmupSchedulerDeps {
  sessions: WarmupSessionStore;
  plans: Pick<WarmupPlanStore, "settleFinished">;
  events: WarmupEventStore;
  clock: WarmupClock;
  // The random id of this core (app/core/src/ids.ts).
  owner: string;
  // The warmupConcurrency setting, read at each tick.
  concurrency: () => number;
  // True while the profile runs for the user or an agent.
  isProfileBusy: (profileId: string) => boolean;
  // Runs the session to its end and calls sessions.finish.
  runSession: (session: WarmupSession) => Promise<void>;
}

export class WarmupScheduler {
  private timer: ReturnType<typeof setInterval> | null = null;
  private ticking = false;
  private readonly running = new Set<Promise<void>>();

  constructor(private readonly deps: WarmupSchedulerDeps) {}

  async tick(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      const { sessions, plans, events, clock, owner } = this.deps;
      const now = clock.now();
      sessions.renewClaims(owner, this.claimExpiry(now));
      sessions.recoverExpired(now);
      sessions.missEnded(now);
      plans.settleFinished();
      this.claimDue(now);
      events.pruneOlderThan(new Date(now.getTime() - EVENT_RETENTION_DAYS * DAY_MS).toISOString());
    } finally {
      this.ticking = false;
    }
  }

  // Every replica runs the tick on its own timer; the one-statement claim of
  // step 4 makes each session run on one core only.
  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      this.tick().catch((error: unknown) => {
        console.error(`warm-up tick of core ${this.deps.owner} failed:`, error);
      });
    }, TICK_MS);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  // Resolves when every session this scheduler started has ended.
  async whenIdle(): Promise<void> {
    while (this.running.size > 0) await Promise.all([...this.running]);
  }

  private claimExpiry(now: Date): string {
    return new Date(now.getTime() + CLAIM_MS).toISOString();
  }

  private claimDue(now: Date): void {
    const { sessions, owner } = this.deps;
    let free = this.deps.concurrency() - sessions.activeCount(owner);
    if (free <= 0) return;
    const started = new Set<string>();
    for (const session of sessions.due(now, DUE_SCAN)) {
      if (free <= 0) break;
      if (started.has(session.profileId) || this.deps.isProfileBusy(session.profileId)) continue;
      if (!sessions.claim(session.id, owner, this.claimExpiry(now))) continue;
      if (!sessions.markRunning(session.id, now.toISOString())) continue;
      started.add(session.profileId);
      free -= 1;
      this.launch(session.id);
    }
  }

  private launch(sessionId: string): void {
    const session = this.deps.sessions.get(sessionId);
    if (!session) throw new Error(`warm-up session ${sessionId} vanished after its claim`);
    const run = this.deps
      .runSession(session)
      .then(
        () => this.failUnfinished(sessionId, "runSession returned without finishing the session"),
        (error: unknown) => {
          console.error(`warm-up session ${sessionId} failed:`, error);
          this.failUnfinished(sessionId, null);
        },
      )
      .finally(() => this.running.delete(run));
    this.running.add(run);
  }

  // A session still claimed or running after its runner ended would hold a
  // slot until its claim expires on another core: end it as failed now.
  private failUnfinished(sessionId: string, complaint: string | null): void {
    const session = this.deps.sessions.get(sessionId);
    if (!session || (session.state !== "claimed" && session.state !== "running")) return;
    if (complaint) console.error(`warm-up session ${sessionId}: ${complaint}`);
    this.deps.sessions.finish(sessionId, {
      state: "failed",
      stopReason: null,
      spentMs: 0,
      pages: 0,
      hosts: [],
      cookieCount: null,
      endedAt: this.deps.clock.now().toISOString(),
    });
  }
}
