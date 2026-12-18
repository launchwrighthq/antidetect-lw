// The holder side of the run lock (team-sharing spec 2.7, D8 to D10). acquire
// takes the lock on the server and starts the heartbeat: one call every 30 s.
// The core stops its own engine 120 s after the last heartbeat answer it
// received, which ends at least 20 s before the 150 s server lease. A
// heartbeat answer with stopRequested asks the holder to stop and upload.
// A checkout lock has no heartbeat (spec 2.12).

import {
  TEAM_HEARTBEAT_SECONDS,
  TEAM_SELF_STOP_SECONDS,
  type AcquireLockResponse,
  type LockKind,
} from "@antidetect/contracts";
import type { TeamProfileClient } from "./teamProfileClient.ts";

export interface LockClock {
  now(): number;
  setTimeout(work: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export const systemClock: LockClock = {
  now: () => Date.now(),
  setTimeout: (work, ms) => {
    const handle = setTimeout(work, ms);
    handle.unref();
    return handle;
  },
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export interface HeldLockHandlers {
  onStopRequested(profileId: string): void;
  onSelfStop(profileId: string): void;
}

export interface HeldLock {
  profileId: string;
  fence: number;
  kind: LockKind;
  lastAnswerAt: number;
}

export interface RunLock {
  acquire(profileId: string, kind?: LockKind, days?: number): Promise<AcquireLockResponse>;
  // Starts the heartbeat of a lock this core holds, such as one a force takeover gave.
  adopt(profileId: string, lock: AcquireLockResponse): void;
  held(profileId: string): HeldLock | undefined;
  // Ends the heartbeat and forgets the lock; the server lease runs out by itself.
  drop(profileId: string): void;
  release(profileId: string, fence: number): Promise<void>;
  dispose(): void;
}

export interface RunLockDeps {
  client: Pick<TeamProfileClient, "acquire" | "heartbeat" | "release">;
  clock?: LockClock;
  handlers: HeldLockHandlers;
  log?: (line: string) => void;
}

interface Entry extends HeldLock {
  beat: unknown;
  deadline: unknown;
  stopSignalled: boolean;
}

export function createRunLock(deps: RunLockDeps): RunLock {
  const clock = deps.clock ?? systemClock;
  const log = deps.log ?? ((line: string) => process.stderr.write(`${line}\n`));
  const entries = new Map<string, Entry>();

  function armDeadline(entry: Entry): void {
    if (entry.deadline !== undefined) clock.clearTimeout(entry.deadline);
    entry.deadline = clock.setTimeout(() => {
      if (entries.get(entry.profileId) !== entry) return;
      log(`team profile ${entry.profileId}: no heartbeat answer for ${TEAM_SELF_STOP_SECONDS} s, stopping its engine`);
      stopTimers(entry);
      entries.delete(entry.profileId);
      deps.handlers.onSelfStop(entry.profileId);
    }, TEAM_SELF_STOP_SECONDS * 1000);
  }

  function scheduleBeat(entry: Entry): void {
    entry.beat = clock.setTimeout(() => void beat(entry), TEAM_HEARTBEAT_SECONDS * 1000);
  }

  async function beat(entry: Entry): Promise<void> {
    if (entries.get(entry.profileId) !== entry) return;
    scheduleBeat(entry);
    try {
      const answer = await deps.client.heartbeat(entry.profileId, entry.fence);
      if (entries.get(entry.profileId) !== entry) return;
      entry.lastAnswerAt = clock.now();
      armDeadline(entry);
      if (answer.stopRequested && !entry.stopSignalled) {
        entry.stopSignalled = true;
        deps.handlers.onStopRequested(entry.profileId);
      }
    } catch (error) {
      log(`team profile ${entry.profileId}: heartbeat failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  function stopTimers(entry: Entry): void {
    if (entry.beat !== undefined) clock.clearTimeout(entry.beat);
    if (entry.deadline !== undefined) clock.clearTimeout(entry.deadline);
  }

  function adopt(profileId: string, lock: AcquireLockResponse): void {
    const previous = entries.get(profileId);
    if (previous) stopTimers(previous);
    const entry: Entry = {
      profileId,
      fence: lock.fence,
      kind: lock.kind,
      lastAnswerAt: clock.now(),
      beat: undefined,
      deadline: undefined,
      stopSignalled: false,
    };
    entries.set(profileId, entry);
    if (lock.kind === "run") {
      scheduleBeat(entry);
      armDeadline(entry);
    }
  }

  function drop(profileId: string): void {
    const entry = entries.get(profileId);
    if (!entry) return;
    stopTimers(entry);
    entries.delete(profileId);
  }

  return {
    async acquire(profileId, kind = "run", days) {
      const lock = await deps.client.acquire(profileId, days === undefined ? { kind } : { kind, days });
      adopt(profileId, lock);
      return lock;
    },
    adopt,
    held: (profileId) => entries.get(profileId),
    drop,
    async release(profileId, fence) {
      drop(profileId);
      await deps.client.release(profileId, fence);
    },
    dispose() {
      for (const profileId of [...entries.keys()]) drop(profileId);
    },
  };
}
