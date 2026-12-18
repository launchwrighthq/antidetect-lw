// The time limit of one call that waits for a proxy (tab-and-domain-proxy spec 2.6). It starts
// when the call arrives, so the wait in the queue of the profile counts too.

import { ruleError } from "./ruleErrors.ts";

// A client waits 130 s for an answer.
export const CALL_LIMIT_MS = 60_000;

// Runs work with a signal that aborts at the limit. The work itself ends on the signal.
export async function inTime<T>(limitMs: number, work: (limit: AbortSignal) => Promise<T>): Promise<T> {
  const limit = new AbortController();
  const timer = setTimeout(() => limit.abort(new Error(`no answer in ${limitMs / 1000} s`)), limitMs);
  try {
    return await work(limit.signal);
  } finally {
    clearTimeout(timer);
  }
}

// Runs work in a queue, inside the limit. A call whose time runs out while it waits is refused
// at once, and its turn in the queue does nothing.
export function queuedInTime<T>(
  limitMs: number,
  enqueue: (task: () => Promise<void>) => Promise<void>,
  work: (limit: AbortSignal) => Promise<T>,
): Promise<T> {
  return inTime(
    limitMs,
    (limit) =>
      new Promise<T>((resolve, reject) => {
        const refuse = (): void => reject(ruleError("proxy_unreachable", "other proxy changes of this profile still run"));
        limit.addEventListener("abort", refuse, { once: true });
        void enqueue(async () => {
          if (limit.aborted) return;
          limit.removeEventListener("abort", refuse);
          try {
            resolve(await work(limit));
          } catch (error) {
            reject(error);
          }
        });
      }),
  );
}
