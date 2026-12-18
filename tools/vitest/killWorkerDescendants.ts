// Vitest setup file. When a forks worker exits, it sends SIGKILL to every
// process it started that still runs. A detached fake engine that a timed-out
// test left behind holds the stderr pipe of its dead worker, and Vitest 5 waits
// for that pipe to close with no time limit. Linux only: it reads /proc.

import { readdirSync, readFileSync } from "node:fs";
import { isMainThread } from "node:worker_threads";

const INSTALLED = Symbol.for("antidetect.killWorkerDescendants");

function isGone(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException).code;
  return code === "ENOENT" || code === "ESRCH";
}

// Parent pid to child pids of every process, from /proc/<pid>/stat.
function childrenByParent(): Map<number, number[]> {
  const children = new Map<number, number[]>();
  for (const entry of readdirSync("/proc")) {
    if (!/^\d+$/.test(entry)) continue;
    let stat: string;
    try {
      stat = readFileSync(`/proc/${entry}/stat`, "utf8");
    } catch (error) {
      if (isGone(error)) continue;
      throw error;
    }
    // The command name in parentheses can hold spaces; the state and the parent pid follow it.
    const parent = Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1]);
    children.set(parent, [...(children.get(parent) ?? []), Number(entry)]);
  }
  return children;
}

function descendants(root: number): number[] {
  const children = childrenByParent();
  const found: number[] = [];
  const queue = [root];
  for (let pid = queue.shift(); pid !== undefined; pid = queue.shift()) {
    for (const child of children.get(pid) ?? []) {
      found.push(child);
      queue.push(child);
    }
  }
  return found;
}

function killDescendants(): void {
  for (const pid of descendants(process.pid)) {
    try {
      process.kill(pid, "SIGKILL");
    } catch (error) {
      if (!isGone(error)) throw error;
    }
  }
}

// A thread pool worker shares the process with the Vitest main process, so it must kill nothing.
const registry = globalThis as Record<symbol, unknown>;
if (process.platform === "linux" && isMainThread && !registry[INSTALLED]) {
  registry[INSTALLED] = true;
  process.on("exit", killDescendants);
  // Vitest stops a forks worker with SIGTERM, which skips the exit event by default.
  process.once("SIGTERM", () => {
    killDescendants();
    process.exit(143);
  });
}
