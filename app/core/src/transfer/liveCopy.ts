// The checked copy of a running profile's kept files (live-backup spec 2.2,
// 2.3, D1, D2). Each try copies the kept files into a staging folder and runs
// quick_check on each SQLite copy. A failed check or a locked file copies
// again after a pause; after the last failed try the copy fails with
// live_copy_torn or live_copy_locked. The live folder is only read.

import { copyFile, mkdir, rm, rmdir } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { listKeptFiles, type KeptFile } from "@antidetect/profiles";
import { isSqliteFile, quickCheck } from "./sqliteCheck.ts";

export const LIVE_COPY_TRIES = 3;
export const LIVE_COPY_RETRY_MS = 500;
export const LIVE_COPY_TORN = "live_copy_torn";
export const LIVE_COPY_LOCKED = "live_copy_locked";
const STAGING_FOLDER = ".staging";
// A -shm file is the wal-index of a process that has the database open. Copied
// at another instant than its -wal it can point past the copied frames, and
// SQLite rebuilds it from the -wal at the next open.
const WAL_INDEX_SUFFIX = "-shm";
// The codes of a copy of a file that another process holds open with a lock (Windows).
const LOCKED_CODES = new Set(["EBUSY", "EPERM", "EACCES"]);
// A running Chrome on Windows locks these. The archive takes the cookies from
// getCookies, and a LevelDB LOCK file is empty.
const COOKIE_JAR = /^Default\/(Network\/)?Cookies(-journal|-wal)?$/;
const LEVELDB_LOCK = "LOCK";

export class LiveCopyTornError extends Error {
  constructor(
    readonly file: string,
    readonly detail: string,
    tries: number,
  ) {
    super(`${LIVE_COPY_TORN}: ${file} failed the SQLite check ${tries} times (${detail})`);
  }
}

export class LiveCopyLockedError extends Error {
  constructor(
    readonly file: string,
    readonly code: string,
    tries: number,
  ) {
    super(`${LIVE_COPY_LOCKED}: ${file} was locked in ${tries} tries (${code})`);
  }
}

export function liveStagingFolder(root: string, jobId: string): string {
  return join(root, STAGING_FOLDER, jobId);
}

// Removes the staging folder of one job, and .staging once no other job uses it.
export async function removeLiveStaging(staging: string): Promise<void> {
  await rm(staging, { recursive: true, force: true });
  try {
    await rmdir(dirname(staging));
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "ENOTEMPTY" && code !== "EEXIST" && code !== "ENOENT") throw error;
  }
}

export interface LiveCopyOptions {
  tries?: number;
  retryMs?: number;
  // The check of one SQLite copy: null passes, else what failed.
  check?: (path: string) => string | null;
  copy?: (from: string, to: string) => Promise<void>;
}

type FailedTry = { kind: "torn"; file: string; detail: string } | { kind: "locked"; file: string; code: string };

function mayLeaveOutLocked(path: string): boolean {
  return COOKIE_JAR.test(path) || basename(path) === LEVELDB_LOCK;
}

// The relative paths of the files copied, or the first locked file that the
// copy needs. A file that vanishes before its copy is left out.
async function copyKeptFiles(
  source: string,
  staging: string,
  files: readonly KeptFile[],
  copy: (from: string, to: string) => Promise<void>,
): Promise<string[] | FailedTry> {
  const copied: string[] = [];
  for (const file of files) {
    if (file.path.endsWith(WAL_INDEX_SUFFIX)) continue;
    const target = join(staging, file.path);
    await mkdir(dirname(target), { recursive: true, mode: 0o700 });
    try {
      await copy(join(source, file.path), target);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? "";
      if (code === "ENOENT") continue;
      if (!LOCKED_CODES.has(code)) throw error;
      if (mayLeaveOutLocked(file.path)) continue;
      return { kind: "locked", file: file.path, code };
    }
    copied.push(file.path);
  }
  return copied;
}

async function firstTornFile(staging: string, copied: readonly string[], check: (path: string) => string | null): Promise<FailedTry | null> {
  for (const file of copied) {
    const path = join(staging, file);
    if (!(await isSqliteFile(path))) continue;
    const detail = check(path);
    if (detail !== null) return { kind: "torn", file, detail };
  }
  return null;
}

async function copyOnce(source: string, staging: string, options: LiveCopyOptions): Promise<FailedTry | null> {
  const kept = await listKeptFiles(source);
  const copied = await copyKeptFiles(source, staging, kept.files, options.copy ?? copyFile);
  if (!Array.isArray(copied)) return copied;
  return firstTornFile(staging, copied, options.check ?? quickCheck);
}

// Leaves a checked copy in staging, or throws with staging removed.
export async function copyLiveProfile(source: string, staging: string, options: LiveCopyOptions = {}): Promise<void> {
  const tries = options.tries ?? LIVE_COPY_TRIES;
  let failed: FailedTry | null = null;
  for (let attempt = 1; attempt <= tries; attempt += 1) {
    if (attempt > 1) await sleep(options.retryMs ?? LIVE_COPY_RETRY_MS);
    await rm(staging, { recursive: true, force: true });
    await mkdir(staging, { recursive: true, mode: 0o700 });
    try {
      failed = await copyOnce(source, staging, options);
    } catch (error) {
      await rm(staging, { recursive: true, force: true });
      throw error;
    }
    if (failed === null) return;
    await rm(staging, { recursive: true, force: true });
  }
  if (failed!.kind === "locked") throw new LiveCopyLockedError(failed!.file, failed!.code, tries);
  throw new LiveCopyTornError(failed!.file, failed!.detail, tries);
}
