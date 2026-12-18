// The engine IPC socket path (agent-control spec 2.2, R2). On Linux and macOS the
// socket sits in a per-user folder with mode 0700, because the engine refuses a
// folder with another owner or any group or other bit. Windows uses a named pipe.

import { chmod, lstat, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";

export interface SocketHost {
  platform: NodeJS.Platform;
  uid: number;
  runtimeDir: string | undefined;
  tmpDir: string;
}

export class SocketFolderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SocketFolderError";
  }
}

export function currentSocketHost(): SocketHost {
  return {
    platform: process.platform,
    uid: process.getuid ? process.getuid() : -1,
    runtimeDir: process.env.XDG_RUNTIME_DIR || undefined,
    tmpDir: tmpdir(),
  };
}

export function socketFolderPath(host: SocketHost): string {
  return host.runtimeDir ? join(host.runtimeDir, "antidetect-lw") : join(host.tmpDir, `antidetect-lw-${host.uid}`);
}

// Creates the folder with mode 0700, or checks the existing one. An owner that is
// not host.uid refuses the launch; a wrong mode alone is repaired.
export async function ensureSocketFolder(folder: string, uid: number): Promise<void> {
  const stats = await lstat(folder).catch(async (error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
    await mkdir(folder, { recursive: true, mode: 0o700 });
    return lstat(folder);
  });
  if (!stats.isDirectory()) {
    throw new SocketFolderError(`engine socket folder ${folder} is not a folder; remove it and launch again`);
  }
  if (stats.uid !== uid) {
    throw new SocketFolderError(
      `engine socket folder ${folder} is owned by uid ${stats.uid}, not by uid ${uid}; remove it and launch again`,
    );
  }
  if ((stats.mode & 0o777) !== 0o700) await chmod(folder, 0o700);
}

// A short path keeps the socket inside the unix-socket path length limit,
// whatever the depth of the profile's data directory.
export async function prepareSocketPath(host: SocketHost = currentSocketHost()): Promise<string> {
  const token = `${Date.now().toString(36)}-${randomBytes(4).toString("hex")}`;
  if (host.platform === "win32") return `\\\\.\\pipe\\antidetect-lw-${token}`;
  const folder = socketFolderPath(host);
  await ensureSocketFolder(folder, host.uid);
  return join(folder, `${token}.sock`);
}
