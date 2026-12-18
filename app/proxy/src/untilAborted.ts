// The result of work, or a rejection as soon as the signal aborts. The work runs on, so it
// needs the signal itself to stop. refusal makes the error from the reason of the signal.
export function untilAborted<T>(
  work: Promise<T>,
  signal: AbortSignal | undefined,
  refusal: (reason: unknown) => unknown = (reason) => reason,
): Promise<T> {
  if (!signal) return work;
  return new Promise((resolve, reject) => {
    const onAbort = (): void => reject(refusal(signal.reason));
    if (signal.aborted) onAbort();
    else signal.addEventListener("abort", onAbort, { once: true });
    void work.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
  });
}
