// Closes every engine of a team profile that an earlier core process left
// running (team-sharing spec 2.7, Q8, R211). A browser runs in its own process
// group, so a dead core leaves it. The core start calls reapOrphans before
// /api serves: it asks the engine to close over its socket, then signals the
// process group. A pid counts only while its command line names the socket,
// so a reused pid is never signalled. The data of a reaped session waits as
// upload_pending.

import { readFileSync, existsSync } from "node:fs";
import { connectIpcClient, type EngineClient } from "@antidetect/engine-host";
import type { TeamProfileStore, TeamSessionRow } from "./teamProfileStore.ts";

export interface OrphanReaperDeps {
  store: TeamProfileStore;
  connect?: (socketPath: string) => Promise<EngineClient>;
  signal?: (pid: number, signal: NodeJS.Signals) => void;
  isAlive?: (pid: number) => boolean;
  commandLine?: (pid: number) => string | null;
  graceMs?: number;
  log?: (line: string) => void;
}

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EPERM") return true;
    return false;
  }
}

function linuxCommandLine(pid: number): string | null {
  const path = `/proc/${pid}/cmdline`;
  if (!existsSync(path)) return null;
  return readFileSync(path, "utf8").replace(/\0/g, " ");
}

function signalGroup(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(-pid, signal);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
    process.kill(pid, signal);
  }
}

async function waitGone(isAlive: (pid: number) => boolean, pid: number, ms: number): Promise<boolean> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (!isAlive(pid)) return true;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return !isAlive(pid);
}

export async function reapOrphans(deps: OrphanReaperDeps): Promise<string[]> {
  const isAlive = deps.isAlive ?? processAlive;
  const commandLine = deps.commandLine ?? (process.platform === "linux" ? linuxCommandLine : () => null);
  const signal = deps.signal ?? signalGroup;
  const connect = deps.connect ?? connectIpcClient;
  const graceMs = deps.graceMs ?? 5000;
  const log = deps.log ?? ((line: string) => process.stderr.write(`${line}\n`));
  const reaped: string[] = [];

  function ownsPid(row: TeamSessionRow): boolean {
    if (!isAlive(row.pid)) return false;
    const line = commandLine(row.pid);
    if (line === null) return process.platform !== "linux";
    return row.socketPath !== null && line.includes(row.socketPath);
  }

  for (const row of deps.store.listSessions()) {
    if (row.corePid === process.pid) continue;
    if (ownsPid(row)) {
      await askClose(row, connect, log);
      if (!(await waitGone(isAlive, row.pid, graceMs))) {
        signal(row.pid, "SIGTERM");
        if (!(await waitGone(isAlive, row.pid, graceMs))) signal(row.pid, "SIGKILL");
        await waitGone(isAlive, row.pid, graceMs);
      }
      log(`team profile ${row.profileId}: closed engine ${row.pid} left by core ${row.corePid}`);
      reaped.push(row.profileId);
    }
    deps.store.transaction(() => {
      deps.store.removeSession(row.profileId);
      // The fence stays: the retry upload commits with it while no other machine took the lock.
      if (deps.store.get(row.profileId)) deps.store.update(row.profileId, { syncState: "upload_pending", uploadPendingSince: row.startedAt });
    });
  }
  return reaped;
}

async function askClose(row: TeamSessionRow, connect: (socketPath: string) => Promise<EngineClient>, log: (line: string) => void): Promise<void> {
  if (row.socketPath === null) return;
  let client: EngineClient | null = null;
  try {
    client = await withTimeout(connect(row.socketPath), 3000);
    await withTimeout(client.call("close", {}), 3000);
  } catch (error) {
    log(`team profile ${row.profileId}: engine socket close failed, signalling the process group: ${String(error)}`);
  } finally {
    await client?.close();
  }
}

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer in ${ms} ms`)), ms);
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}
