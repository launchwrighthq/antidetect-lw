// Profile backups over the backup routes of the core (live-backup spec 2.7). A running profile
// backs up live and keeps running. A wait polls GET /api/transfer-jobs/:id once a second until the
// job ends, and a failed job throws the error class of the code in its error field.

import { setTimeout as sleep } from "node:timers/promises";
import { AntidetectError, errorFor, TimeoutError } from "./errors.ts";
import type { Transport } from "./transport.ts";
import type { BackupEntry, BackupJob } from "./types/results.ts";
import { isRecord } from "./values.ts";

export interface BackupOptions {
  /** Default true: wait until the job ends. */
  wait?: boolean;
  /** The longest wait in milliseconds. Default 600000. */
  timeout?: number;
}

export const BACKUP_TIMEOUT_MS = 600_000;
const POLL_INTERVAL_MS = 1000;
// The core writes a job error as "<code>" or "<code>: <detail>", or as a bare message.
const JOB_ERROR = /^([a-z][a-z0-9_]*)(?::|$)/;

export async function backUp(transport: Transport, profileId: string, options: BackupOptions): Promise<BackupJob> {
  const answer = await transport.request("POST", `/api/profiles/${encodeURIComponent(profileId)}/backups`);
  const job = startedJob(answer, "backup");
  if (options.wait === false) return job;
  return waitForJob(() => readJob(transport, job.id), job, options.timeout ?? BACKUP_TIMEOUT_MS);
}

/** The job of a { job } answer that starts an export or a backup. */
export function startedJob(answer: unknown, kind: string): BackupJob {
  if (!isRecord(answer) || !isRecord(answer.job)) {
    throw new AntidetectError("bad_response", `the ${kind} start is ${JSON.stringify(answer).slice(0, 200)}`);
  }
  return answer.job as unknown as BackupJob;
}

export async function listBackups(transport: Transport, profileId: string): Promise<BackupEntry[]> {
  const backups = await transport.request("GET", `/api/backups?${new URLSearchParams({ profileId })}`);
  if (!Array.isArray(backups)) throw new AntidetectError("bad_response", `the backup list is ${JSON.stringify(backups).slice(0, 200)}`);
  return backups as BackupEntry[];
}

export async function readJob(transport: Transport, jobId: string): Promise<BackupJob> {
  const job = await transport.request("GET", `/api/transfer-jobs/${encodeURIComponent(jobId)}`);
  if (!isRecord(job) || typeof job.state !== "string") throw new AntidetectError("bad_response", `the job is ${JSON.stringify(job).slice(0, 200)}`);
  return job as unknown as BackupJob;
}

/** Poll until the job leaves state running. A failed job throws; timeoutMs bounds the wait. */
export async function waitForJob(read: () => Promise<BackupJob>, first: BackupJob, timeoutMs: number): Promise<BackupJob> {
  const deadline = performance.now() + timeoutMs;
  let job = first;
  while (job.state === "running") {
    if (performance.now() >= deadline) throw new TimeoutError("timeout", `${kindOf(job)} job ${job.id} still runs after ${timeoutMs} ms`, null);
    await sleep(POLL_INTERVAL_MS);
    job = await read();
  }
  if (job.state === "failed") throw jobError(job);
  return job;
}

export function jobError(job: BackupJob): AntidetectError {
  const error = job.error ?? "";
  const kind = kindOf(job);
  const code = JOB_ERROR.exec(error)?.[1] ?? `${kind}_failed`;
  return errorFor(code, `${kind} job ${job.id} failed: ${error}`, null);
}

function kindOf(job: BackupJob): string {
  // A scripted job of a fake can lack the kind.
  return (job.kind as string | undefined) || "backup";
}
