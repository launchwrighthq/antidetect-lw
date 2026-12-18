// The files a restore on another install drops (profile-backup-transfer spec 2.6,
// D5). Chromium encrypts cookie values and saved passwords with a key bound to one
// machine and OS user, so those files and the os_crypt key of Local State go. The
// engine makes a new key at first launch, and the cookies arrive as a pending import.

import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

// Chromium 96 and later on Windows keep the cookie jar under Network/; Linux, macOS and older profiles keep it in Default/.
const BOUND_FILES = [
  "Default/Cookies",
  "Default/Cookies-journal",
  "Default/Network/Cookies",
  "Default/Network/Cookies-journal",
  "Default/Login Data",
  "Default/Login Data-journal",
  "Default/Login Data For Account",
  "Default/Login Data For Account-journal",
];

export async function dropInstallBoundFiles(userDataDir: string): Promise<void> {
  for (const path of BOUND_FILES) await rm(join(userDataDir, path), { force: true });
  await removeOsCryptKey(join(userDataDir, "Local State"));
}

async function removeOsCryptKey(localStatePath: string): Promise<void> {
  let text: string;
  try {
    text = await readFile(localStatePath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
  let state: unknown;
  try {
    state = JSON.parse(text);
  } catch (error) {
    throw new Error(`the restored Local State is not JSON, so its os_crypt key cannot be removed: ${(error as Error).message}`, {
      cause: error,
    });
  }
  if (typeof state !== "object" || state === null || !("os_crypt" in state)) return;
  delete (state as Record<string, unknown>).os_crypt;
  await writeFile(localStatePath, JSON.stringify(state));
}
