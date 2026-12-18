// The folders of an atomic restore (profile-backup-transfer spec 2.12, D11). The
// archive extracts into <dataRoot>/user-data/.restore-<random>/, and a rename puts
// it in place. A Replace first renames the old folder aside, so a failure can put
// it back. The core cleans both kinds at start.

import { randomBytes } from "node:crypto";
import { mkdir, readdir, rename, rm, stat, statfs } from "node:fs/promises";
import { join } from "node:path";
import { unprocessable } from "../errors.ts";

const STAGING_PREFIX = ".restore-";
// .restore-aside.<random>.<profile id>: the id names the folder to put back.
const ASIDE_PREFIX = ".restore-aside.";

export function userDataRoot(dataRoot: string): string {
  return join(dataRoot, "user-data");
}

export function profileFolder(dataRoot: string, profileId: string): string {
  return join(userDataRoot(dataRoot), profileId);
}

export async function newStagingFolder(dataRoot: string): Promise<string> {
  const path = join(userDataRoot(dataRoot), `${STAGING_PREFIX}${randomBytes(8).toString("hex")}`);
  await mkdir(path, { recursive: true, mode: 0o700 });
  return path;
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

// A core that stopped mid-restore leaves a staging folder, or a Replace's old
// folder aside. An aside folder whose profile folder is gone goes back in place.
export async function removeStaleStaging(dataRoot: string): Promise<void> {
  const root = userDataRoot(dataRoot);
  let names: string[];
  try {
    names = await readdir(root);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
  for (const name of names) {
    if (name.startsWith(ASIDE_PREFIX)) {
      const profileId = name.slice(ASIDE_PREFIX.length).split(".").slice(1).join(".");
      const target = join(root, profileId);
      if (profileId && !(await exists(target))) await rename(join(root, name), target);
      else await rm(join(root, name), { recursive: true, force: true });
    } else if (name.startsWith(STAGING_PREFIX)) {
      await rm(join(root, name), { recursive: true, force: true });
    }
  }
}

export async function requireFreeSpace(dataRoot: string, totalFileSize: number): Promise<void> {
  const needed = Math.ceil(totalFileSize * 1.1);
  const info = await statfs(dataRoot);
  const free = Number(info.bavail) * Number(info.bsize);
  if (free < needed) {
    throw unprocessable(`the restore needs ${needed} bytes free in ${dataRoot}, and ${free} bytes are free`, {
      code: "disk_full",
      fields: { neededBytes: needed, freeBytes: free },
    });
  }
}

export interface PlacedFolder {
  // Deletes the old folder of a Replace. Call after every other step succeeded.
  commit(): Promise<void>;
  // Moves the restored folder away and puts the old folder of a Replace back.
  rollback(): Promise<void>;
}

export async function placeStaging(staging: string, dataRoot: string, profileId: string): Promise<PlacedFolder> {
  const target = profileFolder(dataRoot, profileId);
  const aside = join(userDataRoot(dataRoot), `${ASIDE_PREFIX}${randomBytes(8).toString("hex")}.${profileId}`);
  const replaced = await exists(target);
  if (replaced) await rename(target, aside);
  try {
    await rename(staging, target);
  } catch (error) {
    if (replaced) await rename(aside, target);
    throw error;
  }
  return {
    async commit() {
      if (replaced) await rm(aside, { recursive: true, force: true });
    },
    async rollback() {
      await rm(target, { recursive: true, force: true });
      if (replaced) await rename(aside, target);
    },
  };
}
