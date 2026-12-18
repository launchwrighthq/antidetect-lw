// One registry entry as the paid token link of the chain (spec 2.5, 2.7). It reads
// the key for each try, sends the task and hands the answer to the delivery code.
// A key error and a rate-limit pause go to the service state that the puzzle link
// of the same service shares (puzzle mode spec D9). A refused task type stays here.

import { SOLVER_KINDS, type SolverBalance, type SolverKind } from "@antidetect/contracts";
import type { AnswerDelivery, Challenge, SolveAttempt, Solver, SolverContext, SolverSkipReason } from "../types.ts";
import { getBalance, reportIncorrect, runTask } from "./createTaskAdapter.ts";
import { createPostJson, type PostJson } from "./postJson.ts";
import type { ServiceState } from "../serviceState.ts";
import { ProviderError, providerNextStep, redact } from "./providerErrors.ts";
import type { CreateTaskProvider } from "./registry.ts";
import { buildTask, planTask } from "./taskBuilder.ts";

export interface ProviderSolverDeps {
  entry: CreateTaskProvider;
  /** The provider's API key from the secret store, or null when none is set. */
  readKey: () => Promise<string | null>;
  /** The key and pause marks of the service, shared with its puzzle link. */
  state: ServiceState;
  delivery: AnswerDelivery;
  /** Absent, the POST JSON client with the 15 s request timeout runs. */
  http?: PostJson;
}

export interface ProviderSolver extends Solver {
  entry: CreateTaskProvider;
  /** The Test button: getBalance. It clears the service's unavailable mark, and a key error sets it again. */
  testBalance(signal?: AbortSignal): Promise<SolverBalance>;
  /** The provider code that made the service unavailable (2.5), or null. */
  unavailableCode(): string | null;
}

// Every provider of version 1 reports its balance in US dollars.
const BALANCE_CURRENCY = "USD";

function entryKinds(entry: CreateTaskProvider): SolverKind[] {
  return SOLVER_KINDS.filter((kind) => {
    const types = entry.tasks[kind] ?? (kind === "recaptcha-v2" ? entry.recaptchaEnterprise : undefined);
    return Boolean(types?.proxyless || types?.withProxy);
  });
}

function costCents(entry: CreateTaskProvider, challenge: Challenge): number {
  const enterprise = challenge.kind === "recaptcha-v2" && challenge.options.enterprise;
  const per1000 = enterprise ? entry.recaptchaEnterprisePricePer1000Cents : entry.pricePer1000Cents[challenge.kind];
  return (per1000 ?? 0) / 1000;
}

async function captureImage(challenge: Challenge, ctx: SolverContext): Promise<string | undefined> {
  if (challenge.kind !== "image-text" || !challenge.box) return undefined;
  const shot = await ctx.automation.screenshot({ clip: challenge.box, tab: challenge.tabId });
  return shot.dataBase64;
}

export function createProviderSolver(deps: ProviderSolverDeps): ProviderSolver {
  const { entry, readKey, state, delivery } = deps;
  const http = deps.http ?? createPostJson();
  const refusedTypes = new Set<string>();

  function noteError(code: string, taskType: string | undefined, key: string, nowMs: number): void {
    if (providerNextStep(code) === "task-refused" && taskType) refusedTypes.add(taskType);
    state.noteError(code, key, nowMs);
  }

  function failure(error: unknown, ctx: SolverContext, key: string, taskType: string | undefined): SolveAttempt {
    if (ctx.signal.aborted || !(error instanceof ProviderError)) throw error;
    noteError(error.code, taskType, key, ctx.clock.now().getTime());
    ctx.log.warn(`${entry.id}: ${redact(error.message, [key, ctx.proxy?.password])}`);
    return { outcome: "failed", errorCode: error.code, solverId: entry.id };
  }

  async function reportWrong(taskId: string | number | undefined, key: string, ctx: SolverContext): Promise<void> {
    if (taskId === undefined || !entry.reportIncorrect) return;
    // A courtesy that never blocks the chain (2.8): the try returns at once, and a failed report only logs.
    await reportIncorrect(entry, key, taskId, http, ctx.signal).catch((error: unknown) => {
      ctx.log.warn(`${entry.id}: wrong-answer report failed: ${redact(String(error), [key])}`);
    });
  }

  return {
    id: entry.id,
    mode: "token",
    paid: true,
    kinds: entryKinds(entry),
    entry,

    async usable(challenge, ctx): Promise<true | SolverSkipReason> {
      const plan = planTask(entry, challenge, ctx.settings, ctx.proxy);
      if (!plan.ok) return plan.reason;
      if (refusedTypes.has(plan.type)) return "kind";
      const key = await readKey();
      if (!key) return "no-key";
      return state.blocked(key, ctx.clock.now().getTime()) ? "unavailable" : true;
    },

    async attempt(challenge, ctx): Promise<SolveAttempt> {
      const sinceMs = ctx.clock.now().getTime();
      const plan = planTask(entry, challenge, ctx.settings, ctx.proxy);
      if (!plan.ok) return { outcome: "failed", errorCode: plan.reason === "kind" ? "ERROR_TASK_NOT_SUPPORTED" : "no_proxy", solverId: entry.id };
      const key = await readKey();
      if (!key) return { outcome: "failed", errorCode: "no_key", solverId: entry.id };
      let result;
      try {
        const task = buildTask(entry, challenge, plan, ctx.userAgent, await captureImage(challenge, ctx));
        ctx.log.info(`${entry.id}: ${plan.type} for ${challenge.kind} on ${challenge.host}${plan.proxy ? " through the profile's proxy" : ""}`);
        const run = { http, clock: ctx.clock, signal: ctx.signal, answerTimeoutMs: ctx.settings.answerTimeoutSeconds * 1000 };
        result = await runTask(entry, key, task, challenge.kind, run);
      } catch (error) {
        return failure(error, ctx, key, plan.type);
      }
      const cost = costCents(entry, challenge);
      await delivery.deliverToken(challenge, result.answer, ctx);
      if (await delivery.checkSuccess(challenge, ctx, sinceMs)) {
        return { outcome: "solved", costCents: cost, solverId: entry.id };
      }
      if (challenge.kind === "image-text") void reportWrong(result.taskId, key, ctx);
      return { outcome: "failed", errorCode: "check_failed", costCents: cost, solverId: entry.id };
    },

    async testBalance(signal = new AbortController().signal): Promise<SolverBalance> {
      const key = await readKey();
      if (!key) throw new ProviderError("no_key", `${entry.id}: no API key is set`);
      state.clear();
      try {
        const amount = await getBalance(entry, key, http, signal);
        return { amount, currency: BALANCE_CURRENCY, checkedAt: new Date().toISOString() };
      } catch (error) {
        if (error instanceof ProviderError) {
          noteError(error.code, undefined, key, Date.now());
          throw new ProviderError(error.code, redact(error.message, [key]));
        }
        throw error;
      }
    },

    unavailableCode: () => state.unavailableCode(),
  };
}
