// The 10 s team poll of team-sharing spec 2.3. Each round runs every task in
// order; a failing task logs with its index and does not stop the others. A
// core holds one local team account, so one poller per core process runs; the
// server, not this timer, decides every shared fact.

import { TEAM_POLL_SECONDS } from "@antidetect/contracts";

export type TeamPollTask = () => Promise<void>;

export interface TeamPoller {
  start(): void;
  stop(): void;
  runOnce(): Promise<void>;
}

export interface TeamPollerDeps {
  tasks: TeamPollTask[];
  intervalMs?: number;
  setTimer?: (callback: () => void, ms: number) => { clear(): void };
  log?: (line: string) => void;
}

export function createTeamPoller(deps: TeamPollerDeps): TeamPoller {
  const intervalMs = deps.intervalMs ?? TEAM_POLL_SECONDS * 1000;
  const log = deps.log ?? ((line: string) => process.stderr.write(`${line}\n`));
  const setTimer =
    deps.setTimer ??
    ((callback: () => void, ms: number) => {
      const handle = setTimeout(callback, ms);
      handle.unref();
      return { clear: () => clearTimeout(handle) };
    });
  let timer: { clear(): void } | null = null;
  let running = false;

  async function runOnce(): Promise<void> {
    for (const [index, task] of deps.tasks.entries()) {
      try {
        await task();
      } catch (error) {
        log(`team poll task ${index} (${task.name || "anonymous"}) failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }

  function schedule(): void {
    if (!running) return;
    timer = setTimer(() => {
      runOnce().finally(schedule);
    }, intervalMs);
  }

  return {
    start() {
      if (running) return;
      running = true;
      runOnce().finally(schedule);
    },
    stop() {
      running = false;
      timer?.clear();
      timer = null;
    },
    runOnce,
  };
}
