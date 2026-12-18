// Scheduled work (spec 2.2, D15). Every replica ticks; a tick takes the
// scheduler advisory lock on one connection, so one replica runs at a time,
// and scheduler_runs makes each job run once per interval across replicas.
import { TEAM_SCHEDULER_INTERVAL_MINUTES } from "@antidetect/contracts";
import type { ServerContext } from "./context.ts";
import type { Queryable } from "./db/pool.ts";
import { TEAM_SCHEDULER_LOCK_KEY } from "./db/lockKeys.ts";

export interface ScheduledJob {
  name: string;
  run(ctx: ServerContext): Promise<void>;
}

export interface SchedulerLog {
  error(fields: Record<string, unknown>, message: string): void;
}

export interface Scheduler {
  // Answers the names of the jobs this call ran; empty when another replica
  // held the lock or no job was due.
  runOnce(): Promise<string[]>;
  stop(): Promise<void>;
}

export const DEFAULT_SCHEDULER_INTERVAL_MS = TEAM_SCHEDULER_INTERVAL_MINUTES * 60_000;
// A job counts as due a little early, so timer drift never skips a whole interval.
const DUE_FRACTION = 0.9;

async function claimJob(q: Queryable, ctx: ServerContext, job: string, intervalMs: number): Promise<boolean> {
  const now = ctx.now();
  const dueBefore = new Date(now.getTime() - intervalMs * DUE_FRACTION);
  const rows = await q.query(
    `INSERT INTO scheduler_runs (job, last_run_at, replica_id) VALUES ($1, $2, $3)
     ON CONFLICT (job) DO UPDATE SET last_run_at = excluded.last_run_at, replica_id = excluded.replica_id
     WHERE scheduler_runs.last_run_at <= $4
     RETURNING job`,
    [job, now, ctx.replicaId, dueBefore],
  );
  return rows.length === 1;
}

export function startScheduler(
  ctx: ServerContext,
  jobs: ScheduledJob[],
  intervalMs: number = DEFAULT_SCHEDULER_INTERVAL_MS,
  log?: SchedulerLog,
): Scheduler {
  let running: Promise<string[]> | null = null;

  async function tick(): Promise<string[]> {
    return ctx.db.session(async (q) => {
      const [lock] = await q.query<{ ok: boolean }>("SELECT pg_try_advisory_lock($1::bigint) AS ok", [
        TEAM_SCHEDULER_LOCK_KEY,
      ]);
      if (!lock?.ok) return [];
      const ran: string[] = [];
      try {
        for (const job of jobs) {
          if (!(await claimJob(q, ctx, job.name, intervalMs))) continue;
          try {
            await job.run(ctx);
            ran.push(job.name);
          } catch (error) {
            log?.error({ err: error, job: job.name, replicaId: ctx.replicaId }, "scheduled job failed");
            if (!log) throw error;
          }
        }
      } finally {
        await q.query("SELECT pg_advisory_unlock($1::bigint)", [TEAM_SCHEDULER_LOCK_KEY]);
      }
      return ran;
    });
  }

  function runOnce(): Promise<string[]> {
    if (running) return running.then(() => runOnce());
    running = tick().finally(() => {
      running = null;
    });
    return running;
  }

  const timer = setInterval(() => {
    if (running) return;
    runOnce().catch((error: unknown) => log?.error({ err: error, replicaId: ctx.replicaId }, "scheduler tick failed"));
  }, intervalMs);
  timer.unref();

  return {
    runOnce,
    async stop() {
      clearInterval(timer);
      // The caller of runOnce, or the timer's log, already received a tick error.
      if (running) await running.catch(() => undefined);
    },
  };
}
