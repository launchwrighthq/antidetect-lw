// The startup cookie import file of one launch (cookie spec 2.5, step 4). The
// engine reads it from --antidetect-cookie-import, deletes it and applies it.
// On Linux and macOS it sits in the private socket folder (mode 0700), on
// Windows in the temp folder. The file has mode 0600, and the core deletes it
// after the launch in every case, so a failed start leaves no copy.

import { randomBytes } from "node:crypto";
import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { CookieImportHandoff } from "@antidetect/contracts";
import { currentSocketHost, ensureSocketFolder, socketFolderPath, type SocketHost } from "./socketFolder.ts";

async function handoffFolder(host: SocketHost): Promise<string> {
  if (host.platform === "win32") return host.tmpDir;
  const folder = socketFolderPath(host);
  await ensureSocketFolder(folder, host.uid);
  return folder;
}

export async function writeCookieHandoff(
  handoff: CookieImportHandoff,
  host: SocketHost = currentSocketHost(),
): Promise<string> {
  const path = join(await handoffFolder(host), `cookie-import-${randomBytes(8).toString("hex")}.json`);
  // wx refuses a file that exists, so the mode always applies to a new file.
  await writeFile(path, JSON.stringify(handoff), { mode: 0o600, flag: "wx" });
  return path;
}

// The engine deletes the file when it reads it, so a missing file is the normal case.
export async function removeCookieHandoff(path: string): Promise<void> {
  await rm(path, { force: true });
}
