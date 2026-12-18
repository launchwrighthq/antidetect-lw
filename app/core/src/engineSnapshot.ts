// The engine snapshot of a profile (engine-version-updates D13, 2.9). Before the
// first launch on a newer major, the user-data-dir is copied to
// <dataRoot>/engine-snapshots/<profile id>/<old version>/ without the cache
// folders. One snapshot per profile exists. A restore moves the current data to
// <snapshot>.replaced and the snapshot back in. The folder mtime is the time a
// snapshot was taken or replaced, and the 30-day prune at core start reads it.

import { chmod, copyFile, lstat, mkdir, readdir, readlink, rename, rm, stat, symlink, utimes } from "node:fs/promises";
import { join } from "node:path";
import { compareChromeVersions } from "./dataVersion.ts";
import { CHROME_VERSION } from "./engineManifest.ts";
import { notFound } from "./errors.ts";

export const SNAPSHOT_FOLDER = "engine-snapshots";
const REPLACED_SUFFIX = ".replaced";
const PARTIAL_SUFFIX = ".partial";
const DAY_MS = 24 * 60 * 60 * 1000;

export const SNAPSHOT_SKIPPED_FOLDERS: ReadonlySet<string> = new Set([
  "Cache",
  "Code Cache",
  "GPUCache",
  "ShaderCache",
  "GrShaderCache",
  "GraphiteDawnCache",
  "DawnWebGPUCache",
]);

export interface SnapshotInfo {
  version: string;
  takenAt: string;
  path: string;
}

export interface RestoredSnapshot {
  version: string;
  major: number;
  restoredFrom: string;
  replacedPath: string;
}

function profileFolder(dataRoot: string, profileId: string): string {
  if (!/^[A-Za-z0-9_-][A-Za-z0-9._-]*$/.test(profileId)) throw new Error(`profile id "${profileId}" cannot name a snapshot folder`);
  return join(dataRoot, SNAPSHOT_FOLDER, profileId);
}

// Directories, files and symlinks; a socket or a FIFO is left out.
async function copyTree(source: string, target: string): Promise<void> {
  const info = await stat(source);
  await mkdir(target, { mode: 0o700 });
  for (const entry of await readdir(source, { withFileTypes: true })) {
    const from = join(source, entry.name);
    const to = join(target, entry.name);
    if (entry.isDirectory()) {
      if (!SNAPSHOT_SKIPPED_FOLDERS.has(entry.name)) await copyTree(from, to);
    } else if (entry.isSymbolicLink()) {
      await symlink(await readlink(from), to);
    } else if (entry.isFile()) {
      await copyFile(from, to);
      await chmod(to, (await lstat(from)).mode & 0o7777);
    }
  }
  await chmod(target, info.mode & 0o7777);
}

async function entriesOf(folder: string): Promise<string[]> {
  try {
    return await readdir(folder);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw new Error(`cannot read ${folder}: ${(error as Error).message}`, { cause: error });
  }
}

function isSnapshotName(name: string): boolean {
  return CHROME_VERSION.test(name);
}

export async function takeSnapshot(input: {
  dataRoot: string;
  profileId: string;
  userDataDir: string;
  version: string;
  now: Date;
}): Promise<string> {
  if (!CHROME_VERSION.test(input.version)) throw new Error(`"${input.version}" is not a Chrome version`);
  const folder = profileFolder(input.dataRoot, input.profileId);
  const target = join(folder, input.version);
  const partial = target + PARTIAL_SUFFIX;
  try {
    await mkdir(folder, { recursive: true, mode: 0o700 });
    await rm(partial, { recursive: true, force: true });
    await copyTree(input.userDataDir, partial);
    await rm(target, { recursive: true, force: true });
    await rename(partial, target);
    await utimes(target, input.now, input.now);
  } catch (error) {
    const leftover = await rm(partial, { recursive: true, force: true }).then(
      () => "",
      (cleanup: unknown) => `; the partial copy ${partial} remains (${(cleanup as Error).message})`,
    );
    throw new Error(`the engine snapshot of ${input.userDataDir} to ${target} failed: ${(error as Error).message}${leftover}`, {
      cause: error,
    });
  }
  for (const name of await entriesOf(folder)) {
    if (name !== input.version && isSnapshotName(name)) await rm(join(folder, name), { recursive: true, force: true });
  }
  return target;
}

export async function readSnapshot(dataRoot: string, profileId: string): Promise<SnapshotInfo | null> {
  const folder = profileFolder(dataRoot, profileId);
  const names = (await entriesOf(folder)).filter(isSnapshotName).sort((a, b) => compareChromeVersions(b, a));
  const version = names[0];
  if (version === undefined) return null;
  const path = join(folder, version);
  return { version, takenAt: (await stat(path)).mtime.toISOString(), path };
}

export async function restoreSnapshot(input: {
  dataRoot: string;
  profileId: string;
  userDataDir: string;
  now?: Date;
}): Promise<RestoredSnapshot> {
  const snapshot = await readSnapshot(input.dataRoot, input.profileId);
  if (!snapshot) throw notFound(`profile ${input.profileId} has no engine snapshot`);
  const replacedPath = snapshot.path + REPLACED_SUFFIX;
  await rm(replacedPath, { recursive: true, force: true });
  const hadData = await lstat(input.userDataDir).then(() => true, () => false);
  if (hadData) await rename(input.userDataDir, replacedPath);
  try {
    await rename(snapshot.path, input.userDataDir);
  } catch (error) {
    if (hadData) await rename(replacedPath, input.userDataDir);
    throw new Error(`the restore of ${snapshot.path} to ${input.userDataDir} failed: ${(error as Error).message}`, { cause: error });
  }
  const now = input.now ?? new Date();
  if (hadData) await utimes(replacedPath, now, now);
  return {
    version: snapshot.version,
    major: Number(snapshot.version.split(".")[0]),
    restoredFrom: snapshot.path,
    replacedPath,
  };
}

// Removes each snapshot, .replaced copy and leftover partial copy older than maxAgeDays.
export async function pruneSnapshots(dataRoot: string, now: Date, maxAgeDays = 30): Promise<void> {
  const root = join(dataRoot, SNAPSHOT_FOLDER);
  const cutoff = now.getTime() - maxAgeDays * DAY_MS;
  for (const profileId of await entriesOf(root)) {
    const folder = join(root, profileId);
    for (const name of await entriesOf(folder)) {
      const path = join(folder, name);
      if ((await lstat(path)).mtime.getTime() < cutoff) await rm(path, { recursive: true, force: true });
    }
    if ((await entriesOf(folder)).length === 0) await rm(folder, { recursive: true, force: true });
  }
}
