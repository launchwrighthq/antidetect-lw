// An answer call bounded by the try's answer timeout on ctx.clock (captcha
// puzzle mode spec 2.4), shared by the vision rounds, the hCaptcha coordinate
// rounds and the reCAPTCHA grid asks.

import type { SolverContext } from "../types.ts";

/**
 * One answer call, bounded by capMs and the try's deadline on ctx.clock. The
 * call gets its own signal, which a stop of the try or the timeout aborts.
 */
export async function askWithin<T>(ctx: SolverContext, deadlineMs: number, capMs: number, tag: string, ask: (signal: AbortSignal) => Promise<T>): Promise<T | "timeout"> {
  // The screenshots take no signal, so a stop during them shows only here.
  ctx.signal.throwIfAborted();
  const leftMs = deadlineMs - ctx.clock.now().getTime();
  if (leftMs <= 0) return "timeout";
  const call = new AbortController();
  const stop = (): void => call.abort(ctx.signal.reason);
  ctx.signal.addEventListener("abort", stop, { once: true });
  const asking = ask(call.signal);
  const timer = ctx.clock.sleep(Math.min(capMs, leftMs), call.signal).then(
    () => "timeout" as const,
    () => "stopped" as const,
  );
  try {
    const first = await Promise.race([asking, timer]);
    if (first !== "timeout" && first !== "stopped") return first;
    call.abort();
    // The aborted call rejects later; the round has its verdict already.
    asking.catch((error: unknown) => ctx.log.info(`${tag}: the answer call stopped after the timeout (${error instanceof Error ? error.name : String(error)})`));
    ctx.signal.throwIfAborted();
    return "timeout";
  } finally {
    ctx.signal.removeEventListener("abort", stop);
    call.abort();
  }
}
