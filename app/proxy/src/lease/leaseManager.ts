// The lease manager applies the renewal policy of spec 2.4 (D3) to one source.
// It holds the current lease, renews it on expiry, on a fault and on request,
// and fails closed after policy.maxAttempts failed attempts in a row.

import type {
  Lease,
  LeaseCheckResult,
  LeaseClock,
  LeaseEvent,
  LeaseFault,
  LeaseManager,
  LeaseManagerDeps,
} from "./types.ts";
import { untilAborted } from "../untilAborted.ts";
import { ScriptMemoryError, ScriptTimeoutError } from "../script/errors.ts";

const FIRST_BACKOFF_MS = 1000;
// setTimeout fires at once for a delay over 2^31 - 1 ms, so a far expiry re-arms.
const MAX_TIMER_MS = 2 ** 31 - 1;

interface Obtained {
  lease: Lease;
  exitIp: string | null;
}

const realClock: LeaseClock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms).unref(),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

const realSleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// Spec 2.8: a script call over its deadline or memory limit is a timeout fault.
function overLimit(error: unknown): boolean {
  return error instanceof ScriptTimeoutError || error instanceof ScriptMemoryError;
}

export function createLeaseManager(deps: LeaseManagerDeps): LeaseManager {
  const { source, request, policy } = deps;
  if (!Number.isInteger(policy.maxAttempts) || policy.maxAttempts < 1) {
    throw new Error(`policy.maxAttempts must be an integer of 1 or more, got ${policy.maxAttempts}`);
  }
  if (!(policy.leadSeconds >= 0)) {
    throw new Error(`policy.leadSeconds must be 0 or more, got ${policy.leadSeconds}`);
  }
  const clock = deps.clock ?? realClock;
  const sleep = deps.sleep ?? realSleep;
  const leadMs = policy.leadSeconds * 1000;

  let lease: Lease | null = null;
  let exitIp: string | null = null;
  let status: "ok" | "fail" = "ok";
  let timer: unknown = null;
  let renewing: Promise<Lease | null> | null = null;
  let stopped = false;

  const stoppedError = (): Error => new Error(`the lease of the ${source.name} source stopped`);

  const emit = async (fault: LeaseEvent["fault"], fromExit: string | null, toExit: string | null, message?: string) => {
    if (stopped) return;
    const event: LeaseEvent = { at: clock.now(), fault, fromExit, toExit };
    if (message !== undefined) event.message = message;
    await deps.onEvent?.(event);
  };

  const countryOf = (check: LeaseCheckResult): string | null => check.country?.toUpperCase() ?? null;

  // A check country of null is unknown, not another country, so it passes.
  const mismatch = (check: LeaseCheckResult): string | null => {
    const wanted = request.country?.toUpperCase();
    const seen = countryOf(check);
    if (!wanted || seen === null || seen === wanted) return null;
    return `the exit country ${seen} differs from the requested ${wanted}`;
  };

  // A failed check renews the candidate with this fault: the country first, then the gate.
  const rejection = (check: LeaseCheckResult): { fault: LeaseFault; reason: string } | null => {
    const wrongCountry = mismatch(check);
    if (wrongCountry) return { fault: "country_mismatch", reason: wrongCountry };
    if (check.rejected) return { fault: "reputation", reason: `the exit gate rejected the lease: ${check.rejected}` };
    return null;
  };

  const clearTimer = (): void => {
    if (timer !== null) clock.clearTimeout(timer);
    timer = null;
  };

  const armTimer = (current: Lease): void => {
    clearTimer();
    if (stopped || current.expiresAt === undefined) return;
    const renewAt = current.expiresAt - leadMs;
    const delay = Math.max(0, renewAt - clock.now());
    timer = clock.setTimeout(() => {
      timer = null;
      if (lease !== current) return;
      if (clock.now() < renewAt) armTimer(current);
      else void renewOnExpiry();
    }, Math.min(delay, MAX_TIMER_MS));
  };

  // The timer has no caller to take an error, so a failure of onLease or
  // onEvent goes to the process warning stream with the profile id.
  const renewOnExpiry = (): Promise<void> =>
    manager.fault("expired").then(
      () => undefined,
      (error: unknown) =>
        process.emitWarning(`lease renewal on expiry for profile ${request.profileId} failed: ${errorMessage(error)}`),
    );

  const install = async (next: Obtained): Promise<void> => {
    lease = next.lease;
    exitIp = next.exitIp;
    status = "ok";
    armTimer(next.lease);
    await deps.onLease?.(next.lease, next.exitIp);
  };

  const fail = (): void => {
    clearTimer();
    lease = null;
    exitIp = null;
    status = "fail";
  };

  // Up to maxAttempts tries, FIRST_BACKOFF_MS * 2^n apart. A try after a country
  // mismatch or a gate rejection renews that lease with country_mismatch or reputation.
  const obtain = async (base: Lease | null, cause: LeaseFault | null, signal?: AbortSignal): Promise<Obtained | Error> => {
    let basis = base;
    let fault = cause;
    let lastError = "no attempt ran";
    for (let attempt = 0; attempt < policy.maxAttempts; attempt += 1) {
      if (attempt > 0) await sleep(FIRST_BACKOFF_MS * 2 ** (attempt - 1));
      if (stopped || signal?.aborted) return stoppedError();
      try {
        const candidate = basis && fault ? await source.renew(basis, fault, request) : await source.acquire(request);
        if (!candidate) {
          lastError = `the ${source.name} source gave no lease`;
          continue;
        }
        if (!deps.check) return { lease: candidate, exitIp: null };
        const check = await deps.check(candidate, signal);
        if (signal?.aborted) return stoppedError();
        const rejected = rejection(check);
        if (rejected) {
          // Each gate rejection is an event, so the log names the exit and the failed probes (2.3).
          if (rejected.fault === "reputation") await emit("reputation", check.exitIp, null, check.rejected ?? undefined);
          lastError = rejected.reason;
          basis = candidate;
          fault = rejected.fault;
          continue;
        }
        return { lease: candidate, exitIp: check.exitIp };
      } catch (error) {
        lastError = errorMessage(error);
        if (basis && fault && overLimit(error)) fault = "timeout";
      }
    }
    return new Error(`the ${source.name} source gave no working lease after ${policy.maxAttempts} attempts: ${lastError}`);
  };

  // null for a renewal that failed, stopped or was aborted.
  const renew = async (fault: LeaseFault, message?: string, signal?: AbortSignal): Promise<Lease | null> => {
    const from = lease;
    const fromExit = exitIp;
    clearTimer();
    const outcome = await untilAborted(obtain(from, from ? fault : null, signal), signal).catch((error: unknown) => {
      if (signal?.aborted) return null;
      throw error;
    });
    if (stopped) return null;
    if (outcome === null) {
      if (from) armTimer(from);
      return null;
    }
    if (outcome instanceof Error) {
      fail();
      await emit(fault, fromExit, null, message ? `${message}; ${outcome.message}` : outcome.message);
      return null;
    }
    await install(outcome);
    await emit(fault, fromExit, outcome.exitIp, message);
    return outcome.lease;
  };

  // A stored lease that fails its check gives the reason, and start() acquires.
  const reuseStored = async (): Promise<Obtained | string | null> => {
    const stored = deps.storedLease;
    if (policy.onLaunch !== "reuse" || !stored) return null;
    if (stored.expiresAt !== undefined && stored.expiresAt <= clock.now() + leadMs) return null;
    if (!deps.check) return { lease: stored, exitIp: null };
    let check: LeaseCheckResult;
    try {
      check = await deps.check(stored);
    } catch (error) {
      return `the stored lease failed its check: ${errorMessage(error)}`;
    }
    const storedExit = deps.storedExitIp ?? null;
    if (storedExit !== null && check.exitIp !== null && check.exitIp !== storedExit) {
      await emit("exit_changed", storedExit, check.exitIp);
    }
    const wrongCountry = mismatch(check);
    if (wrongCountry) return `the stored lease failed its check: ${wrongCountry}`;
    if (check.rejected) return `the stored lease failed its gate: ${check.rejected}`;
    return { lease: stored, exitIp: check.exitIp };
  };

  // One renewal runs at a time, and a second call gets its result.
  const renewOnce = (fault: LeaseFault, message?: string, signal?: AbortSignal): Promise<Lease | null> => {
    if (source.plainPac) {
      return Promise.reject(new Error(`the ${source.name} source is plain PAC and holds no lease to renew`));
    }
    renewing ??= renew(fault, message, signal).finally(() => {
      renewing = null;
    });
    return renewing;
  };

  const manager: LeaseManager = {
    source,
    async start() {
      if (stopped) throw stoppedError();
      if (source.plainPac) return null;
      const reused = await reuseStored();
      if (stopped) throw stoppedError();
      if (reused && typeof reused !== "string") {
        await install(reused);
        await emit("reused", null, reused.exitIp);
        return reused.lease;
      }
      const outcome = await obtain(null, null);
      if (stopped) throw stoppedError();
      if (outcome instanceof Error) {
        fail();
        await emit("acquire_failed", null, null, reused ? `${reused}; ${outcome.message}` : outcome.message);
        throw outcome;
      }
      await install(outcome);
      await emit("acquired", null, outcome.exitIp, reused ?? undefined);
      return outcome.lease;
    },
    current: () => lease,
    fault: (fault, message) => renewOnce(fault, message),
    async renewNow(signal) {
      // The abort ends only a renewal of this call. One that a fault started runs on.
      const joined = renewing !== null;
      const renewal = renewOnce("manual", undefined, signal);
      const next = await (joined ? untilAborted(renewal, signal) : renewal);
      if (next === null) signal?.throwIfAborted();
      return next;
    },
    route: (url, host) => (source.route ? source.route(url, host) : Promise.resolve("PROXY UPSTREAM")),
    state: () => status,
    stop() {
      stopped = true;
      clearTimer();
    },
  };
  return manager;
}
