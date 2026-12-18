// The live engine that holds a profile folder, if any. Two engines on one
// user-data-dir can corrupt the profile, and an engine of a stopped core keeps
// running until it exits by itself.
//
// Chromium on Linux and macOS marks the folder with the symlink SingletonLock,
// whose target reads "<hostname>-<pid>", and removes it at a clean exit.
// Chromium on Windows holds a locked file instead, so this check finds nothing
// there and Chromium's own singleton stays the only guard.

import { readFile, readlink } from "node:fs/promises";
import { hostname } from "node:os";
import { join } from "node:path";

const SINGLETON_LOCK = "SingletonLock";
const LOCK_TARGET = /^(.+)-(\d+)$/;

export async function liveEnginePid(userDataDir: string): Promise<number | null> {
  const target = await lockTarget(join(userDataDir, SINGLETON_LOCK));
  const parts = target === null ? null : LOCK_TARGET.exec(target);
  // A lock of another host is a folder on a shared disk; Chromium refuses that one itself.
  if (!parts || parts[1] !== hostname()) return null;
  const pid = Number(parts[2]);
  if (!processAlive(pid)) return null;
  return (await runsOnFolder(pid, userDataDir)) ? pid : null;
}

async function lockTarget(path: string): Promise<string | null> {
  try {
    return await readlink(path);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    // ENOENT: no lock. EINVAL: a plain file, as on Windows.
    if (code === "ENOENT" || code === "EINVAL") return null;
    throw new Error(`reading the engine lock ${path} failed: ${(error as Error).message}`, { cause: error });
  }
}

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: the process lives under another user.
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

// A lock left by a killed engine can name a pid that the OS gave to another
// program since. Where /proc exists, the command line must name the folder.
async function runsOnFolder(pid: number, userDataDir: string): Promise<boolean> {
  let commandLine: string;
  try {
    commandLine = await readFile(`/proc/${pid}/cmdline`, "utf8");
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    // ESRCH: the process exited between the two reads.
    if (code === "ESRCH") return false;
    if (code === "ENOENT") return process.platform !== "linux";
    throw new Error(`reading the command line of process ${pid} failed: ${(error as Error).message}`, { cause: error });
  }
  return commandLine.split("\0").some((arg) => arg === `--user-data-dir=${userDataDir}`);
}
