// The lease manager applies the renewal policy to one source. It holds the current lease,
// renews it on expiry, on a fault and on request, and fails closed after policy.maxAttempts
// failed attempts in a row. With policy.recovery on, a failed renewal keeps retrying its base.
// With policy.recovery.atLaunch too, so does a start whose stored lease failed only on faults
// that say nothing about the address.

import type {
  Lease,
  LeaseCheckResult,
  LeaseClock,
  LeaseEvent,
  LeaseFault,
  LeaseManager,
  LeaseManagerDeps,
  LeaseRecoveryState,
} from "./types.ts";
import { failureFaultOf, isNetworkError } from "./networkFault.ts";
import { untilAborted } from "../untilAborted.ts";
import { ScriptMemoryError, ScriptTimeoutError } from "../script/errors.ts";

const FIRST_BACKOFF_MS = 1000;
// setTimeout fires at once for a delay over 2^31 - 1 ms, so a far expiry re-arms.
const MAX_TIMER_MS = 2 ** 31 - 1;
// Faults that say nothing about the address, so a pinned lease checks it again.
const PINNED_FAULTS: ReadonlySet<LeaseFault> = new Set(["timeout", "connect_failed", "unavailable", "expired", "network"]);

interface Obtained {
  lease: Lease;
  exitIp: string | null;
}

// A round that a fault of the host network ended. The base stays, and recovery retries it.
class NetworkRoundError extends Error {}

// A round whose every try failed on a fault of PINNED_FAULTS while the source still listed the
// base. Nothing in it needs a person, so a start may recover on the base.
class RecoverableRoundError extends Error {}

// A stored lease that did not pass its reuse check. checkError is set when the check itself
// failed, which says nothing about the address.
interface ReuseFailure {
  reason: string;
  checkError?: unknown;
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

// A failure that says nothing about the address: a deadline, a failed connect, a busy proxy or
// the host network.
function recoverable(error: unknown): boolean {
  if (overLimit(error)) return true;
  const fault = failureFaultOf(error);
  return fault !== null && PINNED_FAULTS.has(fault);
}

export function createLeaseManager(deps: LeaseManagerDeps): LeaseManager {
  const { source, request, policy } = deps;
  if (!Number.isInteger(policy.maxAttempts) || policy.maxAttempts < 1) {
    throw new Error(`policy.maxAttempts must be an integer of 1 or more, got ${policy.maxAttempts}`);
  }
  if (!(policy.leadSeconds >= 0)) {
    throw new Error(`policy.leadSeconds must be 0 or more, got ${policy.leadSeconds}`);
  }
  const recoveryPolicy = policy.recovery;
  if (recoveryPolicy && !(recoveryPolicy.firstSeconds >= 0)) {
    throw new Error(`policy.recovery.firstSeconds must be 0 or more, got ${recoveryPolicy.firstSeconds}`);
  }
  if (recoveryPolicy && !(recoveryPolicy.maxSeconds >= recoveryPolicy.firstSeconds)) {
    throw new Error(
      `policy.recovery.maxSeconds must be policy.recovery.firstSeconds (${recoveryPolicy.firstSeconds}) or more, got ${recoveryPolicy.maxSeconds}`,
    );
  }
  const recoveryOn = recoveryPolicy?.enabled === true;
  const launchRecoveryOn = recoveryOn && recoveryPolicy?.atLaunch === true;
  const firstGapMs = (recoveryPolicy?.firstSeconds ?? 0) * 1000;
  const maxGapMs = (recoveryPolicy?.maxSeconds ?? 0) * 1000;
  const clock = deps.clock ?? realClock;
  const sleep = deps.sleep ?? realSleep;
  const leadMs = policy.leadSeconds * 1000;

  let lease: Lease | null = null;
  let exitIp: string | null = null;
  let status: "ok" | "fail" | "recovering" = "ok";
  let timer: unknown = null;
  let renewing: Promise<Lease | null> | null = null;
  let stopped = false;
  let recovering: LeaseRecoveryState | null = null;
  // The exit of the recovery base, for the recovered event.
  let recoveryExit: string | null = null;
  let gapMs = firstGapMs;
  let recoveryTimer: unknown = null;
  let lastWakeAt: number | null = null;

  const stoppedError = (): Error => new Error(`the lease of the ${source.name} source stopped`);

  const emit = async (fault: LeaseEvent["fault"], fromExit: string | null, toExit: string | null, message?: string, atLaunch = false) => {
    if (stopped) return;
    const event: LeaseEvent = { at: clock.now(), fault, fromExit, toExit };
    if (message !== undefined) event.message = message;
    if (atLaunch) event.recovering = true;
    if (fault === "exit_changed") event.reason = "reused";
    await deps.onEvent?.(event);
  };

  // storedKept tells the store to keep the stored lease as the base of the next launch.
  const emitLaunchFailure = async (message: string, storedKept: boolean): Promise<void> => {
    if (stopped) return;
    const event: LeaseEvent = { at: clock.now(), fault: "acquire_failed", fromExit: null, toExit: null, message };
    if (storedKept) event.storedKept = true;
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

  // An expired lease cannot be checked again: its renewal would fire at once.
  const reusable = (base: Lease): boolean => base.expiresAt === undefined || base.expiresAt > clock.now() + leadMs;

  // Up to maxAttempts tries, FIRST_BACKOFF_MS * 2^n apart. A try after a country
  // mismatch or a gate rejection renews that lease with country_mismatch or reputation.
  // A pinned renewal, and any renewal for a network fault, checks base again while the source
  // still lists it. With recovery on, a network error ends a renewal at once, so the caller
  // retries the same base later.
  const obtain = async (
    base: Lease | null,
    cause: LeaseFault | null,
    signal?: AbortSignal,
    renewal = false,
    baseExit: string | null = null,
  ): Promise<Obtained | Error> => {
    let basis = base;
    let fault = cause;
    let lastError = "no attempt ran";
    const pinnedFault = cause === "network" || (policy.onFault === "same" && cause !== null && PINNED_FAULTS.has(cause));
    const pinned = base !== null && pinnedFault && reusable(base);
    // null until stillValid answers.
    let stillListed: boolean | null = pinned ? (source.stillValid ? null : true) : false;
    const networkEnds = recoveryOn && renewal && base !== null;
    let recoverableOnly = true;
    let delisted = false;
    for (let attempt = 0; attempt < policy.maxAttempts; attempt += 1) {
      if (attempt > 0) await sleep(FIRST_BACKOFF_MS * 2 ** (attempt - 1));
      if (stopped || signal?.aborted) return stoppedError();
      try {
        if (stillListed === null && base && source.stillValid) {
          stillListed = await source.stillValid(base, request);
          delisted = !stillListed;
        }
        const same = stillListed === true && basis === base && fault === cause;
        let candidate: Lease | null;
        if (same) candidate = base;
        else if (basis && fault) candidate = await source.renew(basis, fault, request);
        else candidate = await source.acquire(request);
        if (!candidate) {
          recoverableOnly = false;
          lastError = `the ${source.name} source gave no lease`;
          continue;
        }
        if (!deps.check) return { lease: candidate, exitIp: same ? baseExit : null };
        const check = await deps.check(candidate, signal);
        if (signal?.aborted) return stoppedError();
        const rejected = rejection(check);
        if (rejected) {
          // Each gate rejection is an event, so the log names the exit and the failed probes (2.3).
          if (rejected.fault === "reputation") await emit("reputation", check.exitIp, null, check.rejected ?? undefined);
          recoverableOnly = false;
          lastError = rejected.reason;
          basis = candidate;
          fault = rejected.fault;
          continue;
        }
        return { lease: candidate, exitIp: check.exitIp };
      } catch (error) {
        if (networkEnds && isNetworkError(error)) {
          return new NetworkRoundError(`the ${source.name} source met a network fault of this host: ${errorMessage(error)}`);
        }
        if (!recoverable(error)) recoverableOnly = false;
        lastError = errorMessage(error);
        // A failed list read says nothing about the address, so the round keeps it.
        if (stillListed === null) stillListed = true;
        if (basis && fault && overLimit(error)) fault = "timeout";
      }
    }
    const message = `the ${source.name} source gave no working lease after ${policy.maxAttempts} attempts: ${lastError}`;
    return recoverableOnly && !delisted ? new RecoverableRoundError(message) : new Error(message);
  };

  // An abort of signal gives null.
  const obtainUntilAborted = (
    base: Lease | null,
    cause: LeaseFault | null,
    baseExit: string | null,
    signal?: AbortSignal,
  ): Promise<Obtained | Error | null> =>
    untilAborted(obtain(base, cause, signal, true, baseExit), signal).catch((error: unknown) => {
      if (signal?.aborted) return null;
      throw error;
    });

  const notifyRecovery = async (state: LeaseRecoveryState | null): Promise<void> => {
    if (stopped) return;
    await deps.onRecovery?.(state);
  };

  const clearRecoveryTimer = (): void => {
    if (recoveryTimer !== null) clock.clearTimeout(recoveryTimer);
    recoveryTimer = null;
  };

  // A timer or wake round has no caller to take an error.
  const warnRound = (error: unknown): void => {
    process.emitWarning(`lease recovery for profile ${request.profileId} failed: ${errorMessage(error)}`);
  };

  // Sets nextAttemptAt one gap from now and arms the timer of the next round.
  const scheduleRecovery = (): void => {
    clearRecoveryTimer();
    if (stopped || !recovering) return;
    recovering = { ...recovering, nextAttemptAt: clock.now() + gapMs };
    recoveryTimer = clock.setTimeout(() => {
      recoveryTimer = null;
      void timerRound().catch(warnRound);
    }, Math.min(gapMs, MAX_TIMER_MS));
  };

  // A round in flight ends first. When it re-armed the timer or ended recovery, this round is void.
  const timerRound = async (): Promise<void> => {
    while (renewing) await renewing.catch(() => null);
    if (stopped || !recovering || recoveryTimer !== null) return;
    await once(() => recoverRound("timer"));
  };

  // atLaunch marks the start event of a launch that opens while the lease recovers.
  const enterRecovery = async (base: Lease, baseExit: string | null, fault: LeaseFault, message: string, atLaunch = false): Promise<void> => {
    clearTimer();
    lease = null;
    exitIp = null;
    status = "recovering";
    gapMs = firstGapMs;
    lastWakeAt = null;
    recoveryExit = baseExit;
    recovering = { since: clock.now(), nextAttemptAt: clock.now() + gapMs, base, fault };
    await emit(fault, baseExit, null, message, atLaunch);
    scheduleRecovery();
    await notifyRecovery(recovering);
  };

  // A failed timer round doubles the gap. A manual round renews to another address and resets
  // the gap. A failed wake round leaves the pending timer as it is.
  const recoverRound = async (kind: "timer" | "wake" | "manual", signal?: AbortSignal): Promise<Lease | null> => {
    const state = recovering;
    if (!state) return null;
    if (kind === "manual") clearRecoveryTimer();
    const outcome = await obtainUntilAborted(state.base, kind === "manual" ? "manual" : state.fault, recoveryExit, signal);
    if (stopped || recovering !== state) return null;
    if (outcome === null || outcome instanceof Error) {
      if (kind === "wake" && recoveryTimer !== null) return null;
      if (outcome !== null) gapMs = kind === "manual" ? firstGapMs : Math.min(gapMs * 2, maxGapMs);
      scheduleRecovery();
      await notifyRecovery(recovering);
      return null;
    }
    const outageSeconds = Math.round((clock.now() - state.since) / 1000);
    const fromExit = recoveryExit;
    clearRecoveryTimer();
    recovering = null;
    recoveryExit = null;
    await install(outcome);
    if (kind === "manual") await emit("manual", fromExit, outcome.exitIp);
    else await emit("recovered", fromExit, outcome.exitIp, `the lease recovered after ${outageSeconds} s of outage`);
    await notifyRecovery(null);
    return outcome.lease;
  };

  // null for a renewal that failed, stopped or was aborted.
  const renew = async (fault: LeaseFault, message?: string, signal?: AbortSignal): Promise<Lease | null> => {
    const from = lease;
    const fromExit = exitIp;
    clearTimer();
    const outcome = await obtainUntilAborted(from, from ? fault : null, fromExit, signal);
    if (stopped) return null;
    if (outcome === null) {
      if (from) armTimer(from);
      return null;
    }
    if (outcome instanceof Error) {
      const text = message ? `${message}; ${outcome.message}` : outcome.message;
      if (recoveryOn && from) {
        await enterRecovery(from, fromExit, outcome instanceof NetworkRoundError ? "network" : fault, text);
        return null;
      }
      fail();
      await emit(fault, fromExit, null, text);
      return null;
    }
    await install(outcome);
    await emit(fault, fromExit, outcome.exitIp, message);
    return outcome.lease;
  };

  // A stored lease that fails its check gives the reason, and start() acquires.
  const reuseStored = async (): Promise<Obtained | ReuseFailure | null> => {
    const stored = deps.storedLease;
    if (policy.onLaunch !== "reuse" || !stored) return null;
    if (stored.expiresAt !== undefined && stored.expiresAt <= clock.now() + leadMs) return null;
    if (!deps.check) return { lease: stored, exitIp: null };
    let check: LeaseCheckResult;
    try {
      check = await deps.check(stored);
    } catch (error) {
      return { reason: `the stored lease failed its check: ${errorMessage(error)}`, checkError: error };
    }
    const storedExit = deps.storedExitIp ?? null;
    if (storedExit !== null && check.exitIp !== null && check.exitIp !== storedExit) {
      await emit("exit_changed", storedExit, check.exitIp);
    }
    const wrongCountry = mismatch(check);
    if (wrongCountry) return { reason: `the stored lease failed its check: ${wrongCountry}` };
    if (check.rejected) return { reason: `the stored lease failed its gate: ${check.rejected}` };
    return { lease: stored, exitIp: check.exitIp };
  };

  // One renewal or recovery round runs at a time, and a second call gets its result.
  const once = (run: () => Promise<Lease | null>): Promise<Lease | null> => {
    renewing ??= run().finally(() => {
      renewing = null;
    });
    return renewing;
  };

  const renewOnce = (fault: LeaseFault, message?: string, signal?: AbortSignal): Promise<Lease | null> => {
    if (source.plainPac) {
      return Promise.reject(new Error(`the ${source.name} source is plain PAC and holds no lease to renew`));
    }
    return once(() => renew(fault, message, signal));
  };

  const manager: LeaseManager = {
    source,
    async start() {
      if (stopped) throw stoppedError();
      if (source.plainPac) return null;
      const reused = await reuseStored();
      if (stopped) throw stoppedError();
      if (reused && "lease" in reused) {
        await install(reused);
        await emit("reused", null, reused.exitIp);
        return reused.lease;
      }
      // A check that failed for a pinned lease, or on the host network, tries the stored lease
      // again: the address moves only when the source no longer lists it.
      const stored = deps.storedLease ?? null;
      const failed = reused?.checkError;
      const retryFault: LeaseFault | null =
        stored === null || failed === undefined ? null : isNetworkError(failed) ? "network" : policy.onFault === "same" ? "timeout" : null;
      const storedExit = deps.storedExitIp ?? null;
      const outcome = await obtain(retryFault === null ? null : stored, retryFault, undefined, false, storedExit);
      if (stopped) throw stoppedError();
      if (outcome instanceof Error) {
        const message = reused ? `${reused.reason}; ${outcome.message}` : outcome.message;
        // A pinned lease, or one on a network fault, whose check and every try failed on a fault
        // that says nothing about the address: the browser opens fail-closed and recovery
        // retries the stored lease.
        if (launchRecoveryOn && stored !== null && retryFault !== null && recoverable(failed) && outcome instanceof RecoverableRoundError) {
          await enterRecovery(stored, storedExit, retryFault, message, true);
          return null;
        }
        fail();
        await emitLaunchFailure(message, retryFault !== null);
        throw outcome;
      }
      await install(outcome);
      await emit("acquired", null, outcome.exitIp, reused?.reason);
      return outcome.lease;
    },
    current: () => lease,
    // A recovering manager already retries its base, so a fault starts nothing.
    fault: (fault, message) => (recovering ? Promise.resolve(null) : renewOnce(fault, message)),
    async renewNow(signal) {
      // The abort ends only a renewal of this call. One that a fault started runs on.
      const joined = renewing !== null;
      const renewal = recovering ? once(() => recoverRound("manual", signal)) : renewOnce("manual", undefined, signal);
      const next = await (joined ? untilAborted(renewal, signal) : renewal);
      if (next === null) signal?.throwIfAborted();
      return next;
    },
    route: (url, host) => (source.route ? source.route(url, host) : Promise.resolve("PROXY UPSTREAM")),
    state: () => status,
    recovery: () => recovering,
    wake() {
      if (stopped || !recovering || renewing) return;
      const now = clock.now();
      if (lastWakeAt !== null && now - lastWakeAt < gapMs) return;
      lastWakeAt = now;
      void once(() => recoverRound("wake")).catch(warnRound);
    },
    stop() {
      stopped = true;
      clearTimer();
      clearRecoveryTimer();
    },
  };
  return manager;
}
