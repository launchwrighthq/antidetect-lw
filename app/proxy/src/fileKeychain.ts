// A file-backed KeychainStore: one JSON object of key to secret, mode 0600,
// under the data directory. It keeps proxy passwords and provider API keys
// across a restart. This is the v1 store; an OS keychain adapter (libsecret on
// Linux, DPAPI on Windows) is a later step behind the same interface.
//
// Each read goes to the file, so no stale copy lives in memory. A write
// replaces the file atomically: a 0600 temp file, then rename.

import { randomBytes } from "node:crypto";
import { readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import type { KeychainStore } from "./keychain.ts";

const FILE_MODE = 0o600;

type Secrets = Record<string, string>;

export async function openFileKeychain(path: string): Promise<KeychainStore> {
  const existing = await statOrNull(path);
  if (existing) {
    assertPrivateMode(path, existing.mode);
    await readSecrets(path);
  } else {
    await writeSecrets(path, {});
  }

  let queue: Promise<unknown> = Promise.resolve();
  // Writes run one at a time, so two concurrent sets never lose one another.
  const serialized = <T>(work: () => Promise<T>): Promise<T> => {
    const next = queue.then(work, work);
    queue = next.catch(() => undefined);
    return next;
  };

  return {
    async get(key) {
      return (await readSecrets(path))[key] ?? null;
    },
    set(key, value) {
      return serialized(async () => {
        const secrets = await readSecrets(path);
        secrets[key] = value;
        await writeSecrets(path, secrets);
      });
    },
    remove(key) {
      return serialized(async () => {
        const secrets = await readSecrets(path);
        if (!(key in secrets)) return;
        delete secrets[key];
        await writeSecrets(path, secrets);
      });
    },
  };
}

// Windows has no POSIX mode bits, so the check runs on POSIX systems only.
function assertPrivateMode(path: string, mode: number): void {
  if (process.platform === "win32") return;
  if ((mode & 0o077) !== 0) {
    const shown = (mode & 0o777).toString(8).padStart(4, "0");
    throw new Error(`secrets file ${path} has mode ${shown}, open to group or others; run: chmod 600 ${path}`);
  }
}

async function statOrNull(path: string): Promise<{ mode: number } | null> {
  try {
    return await stat(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

async function readSecrets(path: string): Promise<Secrets> {
  const text = await readFile(path, "utf8");
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`secrets file ${path} is not valid JSON`);
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error(`secrets file ${path} must hold one JSON object`);
  }
  for (const value of Object.values(parsed)) {
    if (typeof value !== "string") throw new Error(`secrets file ${path} holds a value that is not a string`);
  }
  return parsed as Secrets;
}

async function writeSecrets(path: string, secrets: Secrets): Promise<void> {
  const temp = `${path}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  try {
    await writeFile(temp, `${JSON.stringify(secrets, null, 2)}\n`, { mode: FILE_MODE, flag: "wx" });
    await rename(temp, path);
  } catch (error) {
    await rm(temp, { force: true });
    throw error;
  }
}
