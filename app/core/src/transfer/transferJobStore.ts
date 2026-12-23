// The transfer_jobs rows of profile-backup-transfer spec 2.13 (D12). A running
// row is the hold mark that every core process reads at launch (2.10). The
// owner refreshes heartbeat_at; a running row whose heartbeat is older than
// STALE_AFTER_MS belongs to a core that stopped, so it holds nothing. An ended
// row stays ended: a late finish of an interrupted job changes nothing. A live
// backup or export row holds against the transfers and not a launch.

import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { dirname } from "node:path";
import type { Db } from "@antidetect/profiles";
import { conflict, notFound } from "../errors.ts";
import { PARTIAL_SUFFIX } from "./exportFolder.ts";
import { liveStagingFolder, removeLiveStaging } from "./liveCopy.ts";
import { ensureColumn } from "./tableColumn.ts";
import type { TransferJob, TransferKind, TransferState } from "./transferTypes.ts";

export const STALE_AFTER_MS = 2 * 60_000;
export const INTERRUPTED_ERROR = "interrupted";

interface JobRow {
  id: string;
  kind: TransferKind;
  profile_id: string;
  state: TransferState;
  bytes_done: number;
  bytes_total: number;
  path: string | null;
  size: number | null;
  error: string | null;
  started_at: string;
  finished_at: string | null;
}

const COLUMNS = "id, kind, profile_id, state, bytes_done, bytes_total, path, size, error, started_at, finished_at";

function toJob(row: JobRow): TransferJob {
  return {
    id: row.id,
    kind: row.kind,
    profileId: row.profile_id,
    state: row.state,
    bytesDone: row.bytes_done,
    bytesTotal: row.bytes_total,
    path: row.path,
    size: row.size,
    error: row.error,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
  };
}

export interface FinishInput {
  state: Exclude<TransferState, "running">;
  path?: string | null;
  size?: number;
  error?: string | null;
}

export class TransferJobStore {
  constructor(
    private readonly db: Db,
    private readonly owner: string,
    private readonly clock: () => Date = () => new Date(),
  ) {
    ensureColumn(db, "transfer_jobs", "live", "INTEGER NOT NULL DEFAULT 0");
  }

  private now(): string {
    return this.clock().toISOString();
  }

  private staleBefore(): string {
    return new Date(this.clock().getTime() - STALE_AFTER_MS).toISOString();
  }

  private liveRunning(profileId: string, launchOnly = false): JobRow | undefined {
    const live = launchOnly ? "AND live = 0" : "";
    return this.db
      .prepare(
        `SELECT ${COLUMNS} FROM transfer_jobs WHERE profile_id = ? AND state = 'running' AND heartbeat_at >= ? ${live} ORDER BY started_at LIMIT 1`,
      )
      .get(profileId, this.staleBefore()) as JobRow | undefined;
  }

  // path is where the finished file goes; its .partial sits beside it while the job runs.
  // live marks a backup or an export of a running profile, which lets a launch through.
  start(kind: TransferKind, profileId: string, bytesTotal: number, path: string | null = null, live = false): TransferJob {
    const insert = this.db.transaction((): TransferJob => {
      const running = this.liveRunning(profileId);
      if (running) {
        throw conflict(`profile ${profileId} is busy with a running ${running.kind}`, {
          code: "profile_busy",
          fields: { operation: running.kind },
        });
      }
      const now = this.now();
      const id = `job-${randomUUID()}`;
      this.db
        .prepare(
          `INSERT INTO transfer_jobs (id, kind, profile_id, state, bytes_done, bytes_total, path, error, owner, heartbeat_at, started_at, finished_at, live)
           VALUES (?, ?, ?, 'running', 0, ?, ?, NULL, ?, ?, ?, NULL, ?)`,
        )
        .run(id, kind, profileId, bytesTotal, path, this.owner, now, now, live ? 1 : 0);
      return this.getOrThrow(id);
    });
    return insert.immediate();
  }

  progress(id: string, bytesDone: number): void {
    this.db
      .prepare("UPDATE transfer_jobs SET bytes_done = ?, heartbeat_at = ? WHERE id = ? AND state = 'running'")
      .run(bytesDone, this.now(), id);
  }

  setTotal(id: string, bytesTotal: number): void {
    this.db
      .prepare("UPDATE transfer_jobs SET bytes_total = ?, heartbeat_at = ? WHERE id = ? AND state = 'running'")
      .run(bytesTotal, this.now(), id);
  }

  setPath(id: string, path: string): void {
    this.db.prepare("UPDATE transfer_jobs SET path = ?, heartbeat_at = ? WHERE id = ? AND state = 'running'").run(path, this.now(), id);
  }

  heartbeat(id: string): void {
    this.db.prepare("UPDATE transfer_jobs SET heartbeat_at = ? WHERE id = ? AND state = 'running'").run(this.now(), id);
  }

  finish(id: string, input: FinishInput): TransferJob {
    const now = this.now();
    const current = this.getOrThrow(id);
    const bytesDone = input.state === "done" ? current.bytesTotal : current.bytesDone;
    this.db
      .prepare(
        "UPDATE transfer_jobs SET state = ?, path = ?, size = ?, error = ?, bytes_done = ?, heartbeat_at = ?, finished_at = ? WHERE id = ? AND state = 'running'",
      )
      .run(
        input.state,
        input.path === undefined ? current.path : input.path,
        input.size ?? null,
        input.error ?? null,
        bytesDone,
        now,
        now,
        id,
      );
    return this.getOrThrow(id);
  }

  get(id: string): TransferJob | null {
    const row = this.db.prepare(`SELECT ${COLUMNS} FROM transfer_jobs WHERE id = ?`).get(id) as JobRow | undefined;
    return row ? toJob(row) : null;
  }

  getOrThrow(id: string): TransferJob {
    const job = this.get(id);
    if (!job) throw notFound(`no transfer job ${id}`);
    return job;
  }

  runningOperation(profileId: string): TransferKind | null {
    return this.liveRunning(profileId)?.kind ?? null;
  }

  // The operation that refuses a launch of the profile: a live backup does not.
  launchBlocking(profileId: string): TransferKind | null {
    return this.liveRunning(profileId, true)?.kind ?? null;
  }

  runningJob(profileId: string): TransferJob | null {
    const row = this.liveRunning(profileId);
    return row ? toJob(row) : null;
  }

  // At core start and on the recovery timer (spec 2.13): a running job whose
  // owner stopped beating fails with error interrupted, and its .partial file
  // goes. A live job of a second core keeps running.
  async recoverInterrupted(): Promise<void> {
    const stale = this.db
      .prepare(`SELECT ${COLUMNS} FROM transfer_jobs WHERE state = 'running' AND heartbeat_at < ?`)
      .all(this.staleBefore()) as JobRow[];
    await this.interrupt(stale);
  }

  // At a clean stop: every running job of this core process ends interrupted.
  async interruptOwn(): Promise<void> {
    const own = this.db
      .prepare(`SELECT ${COLUMNS} FROM transfer_jobs WHERE state = 'running' AND owner = ?`)
      .all(this.owner) as JobRow[];
    await this.interrupt(own);
  }

  // The row ends first, so the late finish of a job still writing keeps it interrupted.
  // A backup path is <backupFolder>/<profile id>/<file> and an export path is
  // <exportFolder>/<file>: each names the folder of its live staging.
  private async interrupt(rows: readonly JobRow[]): Promise<void> {
    for (const row of rows) {
      this.finish(row.id, { state: "failed", error: INTERRUPTED_ERROR });
      if (row.path === null) continue;
      await rm(`${row.path}${PARTIAL_SUFFIX}`, { force: true });
      if (row.kind === "backup") await removeLiveStaging(liveStagingFolder(dirname(dirname(row.path)), row.id));
      if (row.kind === "export") await removeLiveStaging(liveStagingFolder(dirname(row.path), row.id));
    }
  }
}
