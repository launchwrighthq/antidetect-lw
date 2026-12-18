// The time source of the warm-up service. The scheduler, the session runner
// and the browsing loop read the time and wait through it, so a test drives
// them with createFakeClock and no real wait.

export interface WarmupClock {
  now(): Date;
  // Resolves after ms, or rejects with the abort reason when signal aborts.
  sleep(ms: number, signal?: AbortSignal): Promise<void>;
}

export interface FakeClock extends WarmupClock {
  // Moves the time forward and resolves every sleep whose wake time is reached.
  advance(ms: number): void;
  // The sleeps that wait for an advance.
  pendingSleeps(): number;
}

function abortReason(signal: AbortSignal): unknown {
  return signal.reason ?? new DOMException("The sleep was aborted", "AbortError");
}

export const systemClock: WarmupClock = {
  now: () => new Date(),
  sleep(ms, signal) {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(abortReason(signal));
        return;
      }
      const onAbort = (): void => {
        clearTimeout(timer);
        reject(abortReason(signal as AbortSignal));
      };
      const timer = setTimeout(() => {
        signal?.removeEventListener("abort", onAbort);
        resolve();
      }, Math.max(0, ms));
      signal?.addEventListener("abort", onAbort, { once: true });
    });
  },
};

interface Sleeper {
  wakeAt: number;
  order: number;
  resolve: () => void;
}

export function createFakeClock(start: Date): FakeClock {
  let nowMs = start.getTime();
  let order = 0;
  const sleepers = new Set<Sleeper>();

  return {
    now: () => new Date(nowMs),
    sleep(ms, signal) {
      return new Promise((resolve, reject) => {
        if (signal?.aborted) {
          reject(abortReason(signal));
          return;
        }
        const sleeper: Sleeper = { wakeAt: nowMs + Math.max(0, ms), order: order++, resolve };
        if (ms <= 0) {
          resolve();
          return;
        }
        sleepers.add(sleeper);
        signal?.addEventListener(
          "abort",
          () => {
            if (sleepers.delete(sleeper)) reject(abortReason(signal));
          },
          { once: true },
        );
      });
    },
    advance(ms) {
      if (ms < 0) throw new RangeError(`advance needs a non-negative ms, got ${ms}`);
      nowMs += ms;
      const due = [...sleepers].filter((sleeper) => sleeper.wakeAt <= nowMs).sort((a, b) => a.wakeAt - b.wakeAt || a.order - b.order);
      for (const sleeper of due) {
        sleepers.delete(sleeper);
        sleeper.resolve();
      }
    },
    pendingSleeps: () => sleepers.size,
  };
}
