// Runs the items of a batch job (bulk-actions spec 2.5, 2.6). Launch items share
// bulkLaunchConcurrency slots across batches, stops run 8 at a time, every other
// action one at a time. A low-memory or display failure skips the queued items
// (D5, D6); cancel lets items in flight finish and cancels the queued ones (D7).
// The map below holds only the in-process handles of jobs this core runs; every
// state a reader sees is in the database. After shutdown nothing is written, so
// the next start marks the open rows interrupted (D2).

import { randomUUID } from "node:crypto";
import {
  BULK_STOP_CONCURRENCY,
  LOW_MEMORY_BYTES,
  type BatchAction,
} from "@antidetect/contracts";
import { GroupNotFoundError, ProfileNotFoundError, type Db } from "@antidetect/profiles";
import { CoreApi, type CoreContext } from "./coreApi.ts";
import { HttpError } from "./errors.ts";
import { BatchStore, type NewBatchItem } from "./batchStore.ts";
import type { BatchDto } from "./batchDto.ts";
import type { BatchDeps, BatchPlan, CookieImportPort, OrganisationPort, PlannedItem } from "./batchPlan.ts";

export interface BatchRunnerDeps {
  store: BatchStore;
  launchConcurrency(): number;
  availableMemoryBytes(): Promise<number>;
  now?: () => string;
}

interface Job {
  id: string;
  action: BatchAction;
  items: PlannedItem[];
  queue: number[];
  cancelled: boolean;
  stopped: boolean;
  done: Promise<void>;
}

const STATUS_CODES: Record<number, string> = {
  400: "bad_request",
  404: "not_found",
  409: "conflict",
  422: "unprocessable",
  501: "not_implemented",
  503: "unavailable",
};

const GIB = 1024 ** 3;

export function lowMemoryMessage(freeBytes: number): string {
  return `Launch stopped: ${(freeBytes / GIB).toFixed(1)} GB free, ${(LOW_MEMORY_BYTES / GIB).toFixed(1)} GB needed.`;
}

// The code and message of a failed item: the code of the single route (D3).
export function itemFailure(error: unknown): { code: string; message: string } {
  if (error instanceof HttpError) {
    const code = error.code ?? STATUS_CODES[error.statusCode] ?? "internal";
    return { code, message: error.statusCode === 500 ? "internal error" : error.message };
  }
  if (error instanceof ProfileNotFoundError || error instanceof GroupNotFoundError) {
    return { code: "not_found", message: error.message };
  }
  return { code: "internal", message: "internal error" };
}

// Actions whose items start engines: they share the launch slots and the memory guard.
const LAUNCH_ACTIONS: ReadonlySet<BatchAction> = new Set(["launch", "restore"]);

function noSuchBatch(id: string): HttpError {
  return new HttpError(404, `no batch ${id}`, { code: "no_such_batch" });
}

export class BatchRunner {
  private readonly jobs = new Map<string, Job>();
  private halted = false;
  private launchesInFlight = 0;
  private launchWaiters: Array<() => void> = [];
  private gateTail: Promise<unknown> = Promise.resolve();

  constructor(private readonly deps: BatchRunnerDeps) {}

  private now(): string {
    return this.deps.now ? this.deps.now() : new Date().toISOString();
  }

  // Throws core_stopping after shutdown, so a caller can refuse before its own writes.
  assertAccepting(): void {
    if (this.halted) throw new HttpError(503, "the core is stopping; start the batch again after it restarts", { code: "core_stopping" });
  }

  start(action: BatchAction, plan: BatchPlan): BatchDto {
    this.assertAccepting();
    const store = this.deps.store;
    store.prune();
    const held = plan.ignoreHeld
      ? new Set<string>()
      : store.heldProfiles(plan.items.flatMap((item) => (item.profileId && !item.skip ? [item.profileId] : [])));
    const rows = plan.items.map((item) => initialRow(item, held));
    const id = randomUUID();
    store.create(id, action, plan.storedParams, rows, this.now());
    const job: Job = {
      id,
      action,
      items: plan.items,
      queue: rows.flatMap((row, seq) => (row.state === "queued" ? [seq] : [])),
      cancelled: false,
      stopped: false,
      done: Promise.resolve(),
    };
    this.jobs.set(id, job);
    job.done = this.execute(job)
      .catch((error: unknown) => {
        const detail = error instanceof Error && error.stack ? error.stack : String(error);
        process.stderr.write(`batch ${id} (${action}) stopped on an error: ${detail}\n`);
      })
      .finally(() => this.jobs.delete(id));
    return this.read(id);
  }

  read(id: string): BatchDto {
    const batch = this.deps.store.get(id);
    if (!batch) throw noSuchBatch(id);
    return batch;
  }

  // A batch that ended answers unchanged.
  cancel(id: string): BatchDto {
    const job = this.jobs.get(id);
    const state = this.deps.store.state(id);
    if (state === null) throw noSuchBatch(id);
    if (job && state === "running" && !job.cancelled) {
      job.cancelled = true;
      this.deps.store.setState(id, "cancelling");
      this.deps.store.endQueued(id, "cancelled", null, null, this.now());
    }
    return this.read(id);
  }

  // Resolves when the job of this process for the batch has ended.
  settled(id: string): Promise<void> {
    return this.jobs.get(id)?.done ?? Promise.resolve();
  }

  // The core stops: no item starts and no row changes after this.
  shutdown(): void {
    this.halted = true;
    for (const wake of this.launchWaiters.splice(0)) wake();
  }

  private async execute(job: Job): Promise<void> {
    const limit = LAUNCH_ACTIONS.has(job.action) ? this.deps.launchConcurrency() : job.action === "stop" ? BULK_STOP_CONCURRENCY : 1;
    const workers = Array.from({ length: Math.min(limit, job.queue.length) }, () => this.worker(job));
    await Promise.all(workers);
    if (this.halted) return;
    this.deps.store.setState(job.id, job.cancelled ? "cancelled" : "finished", this.now());
    this.deps.store.prune();
  }

  private async worker(job: Job): Promise<void> {
    for (;;) {
      const release = LAUNCH_ACTIONS.has(job.action) ? await this.acquireLaunchSlot() : () => undefined;
      try {
        const seq = await this.claim(job);
        if (seq === null) return;
        await this.runItem(job, seq);
      } finally {
        release();
      }
    }
  }

  private open(job: Job): boolean {
    return !this.halted && !job.cancelled && !job.stopped;
  }

  // One claim at a time across jobs, so each launch reads memory after the last start.
  private claim(job: Job): Promise<number | null> {
    const next = this.gateTail.then(() => this.claimNext(job));
    // The caller gets the error through next; the gate only waits for the claim to settle.
    this.gateTail = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  private async claimNext(job: Job): Promise<number | null> {
    if (!this.open(job)) return null;
    const seq = job.queue.shift();
    if (seq === undefined) return null;
    if (LAUNCH_ACTIONS.has(job.action)) {
      const free = await this.deps.availableMemoryBytes();
      // A cancel during the read already marked this queued item cancelled.
      if (!this.open(job)) return null;
      if (free < LOW_MEMORY_BYTES) {
        const message = lowMemoryMessage(free);
        const now = this.now();
        this.deps.store.setItem(job.id, seq, { state: "failed", code: "low_memory", message, startedAt: now, finishedAt: now });
        this.stopEarly(job, "low_memory", message);
        return null;
      }
    }
    this.deps.store.setItem(job.id, seq, { state: "running", startedAt: this.now() });
    return seq;
  }

  private async runItem(job: Job, seq: number): Promise<void> {
    const item = job.items[seq] as PlannedItem;
    try {
      const outcome = await item.run();
      if (this.halted) return;
      this.deps.store.setItem(job.id, seq, {
        state: "done",
        resultProfileId: outcome.resultProfileId ?? null,
        message: outcome.message ?? null,
        finishedAt: this.now(),
      });
    } catch (error) {
      if (this.halted) return;
      const failure = itemFailure(error);
      if (failure.code === "internal") {
        const detail = error instanceof Error && error.stack ? error.stack : String(error);
        process.stderr.write(`batch ${job.id} item ${seq} (${job.action}) failed: ${detail}\n`);
      }
      this.deps.store.setItem(job.id, seq, { state: "failed", ...failure, finishedAt: this.now() });
      if (failure.code === "display_unavailable") this.stopEarly(job, failure.code, failure.message);
    }
  }

  // A host-level failure: every queued item is skipped with its code (D6).
  private stopEarly(job: Job, code: string, message: string): void {
    if (job.stopped) return;
    job.stopped = true;
    this.deps.store.endQueued(job.id, "skipped", code, message, this.now());
  }

  private async acquireLaunchSlot(): Promise<() => void> {
    while (!this.halted && this.launchesInFlight >= this.deps.launchConcurrency()) {
      await new Promise<void>((wake) => this.launchWaiters.push(wake));
    }
    this.launchesInFlight += 1;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.launchesInFlight -= 1;
      this.launchWaiters.shift()?.();
    };
  }
}

function initialRow(item: PlannedItem, held: Set<string>): NewBatchItem {
  const base = { profileId: item.profileId, row: item.row, label: item.label, proxyLabel: item.proxyLabel };
  if (item.skip) return { ...base, state: "skipped", code: item.skip.code, message: item.skip.message };
  if (item.profileId && held.has(item.profileId)) {
    return { ...base, state: "skipped", code: "in_other_batch", message: `profile ${item.label} is in another running batch` };
  }
  return { ...base, state: "queued", code: null, message: null };
}

export interface BatchJobs {
  store: BatchStore;
  runner: BatchRunner;
  deps: BatchDeps;
}

export interface BatchJobsOptions {
  db: Db;
  ctx: CoreContext;
  availableMemoryBytes(): Promise<number>;
  organisation?: OrganisationPort;
  cookies?: CookieImportPort;
}

export function createBatchJobs(options: BatchJobsOptions): BatchJobs {
  const store = new BatchStore(options.db);
  const runner = new BatchRunner({
    store,
    launchConcurrency: () => options.ctx.settings.bulkLaunchConcurrency(),
    availableMemoryBytes: options.availableMemoryBytes,
  });
  const deps: BatchDeps = {
    api: new CoreApi(options.ctx),
    ctx: options.ctx,
    availableMemoryBytes: options.availableMemoryBytes,
    ...(options.organisation ? { organisation: options.organisation } : {}),
    ...(options.cookies ? { cookies: options.cookies } : {}),
  };
  return { store, runner, deps };
}
