// The one-time move of the data folder to its public name (public open-source spec
// 2.3, D3, R3). It runs before any database opens. It never deletes the old folder:
// a failed move leaves it in place and the core uses it.

import { lstat, readdir, rename, rmdir } from "node:fs/promises";
import { join } from "node:path";

export const DATA_FOLDER_NAME = ".antidetect-lw";
export const OLD_DATA_FOLDER_NAME = ".antidetect-vp";

async function exists(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

// An installer may create the new folder empty before the first start. An empty
// folder holds no profile, so it does not count as a second data folder.
async function removeIfEmpty(path: string): Promise<boolean> {
  const stats = await lstat(path);
  if (!stats.isDirectory() || (await readdir(path)).length > 0) return false;
  await rmdir(path);
  return true;
}

// Returns the data folder the core uses under home, and logs each choice it makes.
export async function moveOldDataFolder(home: string, log: (line: string) => void): Promise<string> {
  const target = join(home, DATA_FOLDER_NAME);
  const old = join(home, OLD_DATA_FOLDER_NAME);
  if (!(await exists(old))) return target;
  if ((await exists(target)) && !(await removeIfEmpty(target))) {
    log(`data folder: both ${old} and ${target} exist; uses ${target} and leaves ${old} in place`);
    return target;
  }
  try {
    await rename(old, target);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    log(`data folder: cannot move ${old} to ${target} (${reason}); uses ${old}`);
    return old;
  }
  log(`data folder: moved ${old} to ${target}`);
  return target;
}
