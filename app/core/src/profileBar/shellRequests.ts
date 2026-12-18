// The requests of the core to the desktop shell, which long-polls GET /api/shell/requests (one-window
// spec 2.4). The first waiting poll takes a request, and each request goes out once. A request
// lives as long as its activation token. The shell runs on this desktop beside this core, so the
// queue stays in process memory.

import type { ShellRequest } from "@antidetect/contracts";
import { ACTIVATION_TOKEN_TTL_MS } from "./activationTokens.ts";

export const SHELL_REQUEST_MAX_WAIT_MS = 25_000;

export interface ShellRequests {
  push(request: ShellRequest): void;
  // The next request, or null after waitMs or when signal aborts.
  next(waitMs: number, signal?: AbortSignal): Promise<ShellRequest | null>;
}

export function createShellRequests(now: () => number = Date.now): ShellRequests {
  const queue: { request: ShellRequest; at: number }[] = [];
  const waiters: ((request: ShellRequest) => void)[] = [];

  function fresh(): ShellRequest | null {
    while (queue.length > 0) {
      const entry = queue.shift()!;
      if (now() - entry.at <= ACTIVATION_TOKEN_TTL_MS) return entry.request;
    }
    return null;
  }

  return {
    push(request) {
      const waiter = waiters.shift();
      if (waiter) waiter(request);
      else queue.push({ request, at: now() });
    },
    next(waitMs, signal) {
      const ready = fresh();
      if (ready !== null || waitMs <= 0 || signal?.aborted) return Promise.resolve(ready);
      return new Promise((resolve) => {
        const finish = (request: ShellRequest | null) => {
          clearTimeout(timer);
          signal?.removeEventListener("abort", stop);
          const index = waiters.indexOf(take);
          if (index >= 0) waiters.splice(index, 1);
          resolve(request);
        };
        const take = (request: ShellRequest) => finish(request);
        const stop = () => finish(null);
        const timer = setTimeout(stop, waitMs);
        signal?.addEventListener("abort", stop, { once: true });
        waiters.push(take);
      });
    },
  };
}
