// The createTask protocol of every registry entry (spec 2.7, D12): createTask, then
// getTaskResult at the entry's interval until ready, the answer timeout or an error;
// a token task parses its answer per kind, a puzzle task returns the raw solution;
// getBalance for the Test button; the optional wrong-answer report.

import type { SolverKind } from "@antidetect/contracts";
import type { WarmupClock } from "../../warmup/clock.ts";
import type { ProviderAnswer } from "../types.ts";
import type { PostJson } from "./postJson.ts";
import { ProviderError } from "./providerErrors.ts";
import type { CreateTaskProvider } from "./registry.ts";
import { parseAnswer } from "./taskBuilder.ts";

export interface TaskRun {
  http: PostJson;
  clock: WarmupClock;
  signal: AbortSignal;
  answerTimeoutMs: number;
}

export interface TaskResult {
  /** Absent when createTask answered at once, such as an image task at CapSolver. */
  taskId?: string | number;
  answer: ProviderAnswer;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function call(entry: CreateTaskProvider, path: string, body: Record<string, unknown>, http: PostJson, signal: AbortSignal): Promise<Record<string, unknown>> {
  const response = await http(`${entry.baseUrl}${path}`, body, signal);
  if (response.status >= 500) throw new ProviderError(`http_${response.status}`, `${entry.id} ${path}: HTTP ${response.status}`);
  const answer = response.body;
  if (isRecord(answer) && typeof answer.errorId === "number" && answer.errorId !== 0) {
    const code = typeof answer.errorCode === "string" && answer.errorCode ? answer.errorCode : "ERROR_UNKNOWN";
    const description = typeof answer.errorDescription === "string" ? answer.errorDescription : "";
    throw new ProviderError(code, `${entry.id} ${path}: ${code} ${description}`.trim());
  }
  if (response.status >= 400) throw new ProviderError(`http_${response.status}`, `${entry.id} ${path}: HTTP ${response.status}`);
  if (!isRecord(answer)) throw new ProviderError("bad_response", `${entry.id} ${path}: the body is not a JSON object`);
  return answer;
}

function readyAnswer<T>(entry: CreateTaskProvider, parse: (solution: unknown) => T, body: Record<string, unknown>): T | null {
  if (body.status === "ready") return parse(body.solution);
  if (body.status === "failed") throw new ProviderError("task_failed", `${entry.id}: the task failed`);
  return null;
}

/** The solution object of a ready puzzle task; the caller checks its fields. */
export interface RawTaskResult {
  taskId?: string | number;
  solution: Record<string, unknown>;
}

function rawSolution(solution: unknown): Record<string, unknown> {
  if (!isRecord(solution)) throw new ProviderError("answer_incomplete", "the puzzle answer has no solution object");
  return solution;
}

/** Create a token task and wait for its answer. Throws ProviderError; rethrows the abort reason of run.signal. */
export async function runTask(entry: CreateTaskProvider, key: string, task: Record<string, unknown>, kind: SolverKind, run: TaskRun): Promise<TaskResult> {
  return untilReady(entry, key, task, run, (solution): ProviderAnswer => parseAnswer(kind, solution));
}

/** Create a puzzle task and wait for its solution object. Throws as runTask does. */
export async function runRawTask(entry: CreateTaskProvider, key: string, task: Record<string, unknown>, run: TaskRun): Promise<RawTaskResult> {
  const { taskId, answer } = await untilReady(entry, key, task, run, rawSolution);
  return taskId === undefined ? { solution: answer } : { taskId, solution: answer };
}

async function untilReady<T>(
  entry: CreateTaskProvider,
  key: string,
  task: Record<string, unknown>,
  run: TaskRun,
  parse: (solution: unknown) => T,
): Promise<{ taskId?: string | number; answer: T }> {
  const startMs = run.clock.now().getTime();
  const created = await call(entry, "/createTask", { clientKey: key, task }, run.http, run.signal);
  const immediate = readyAnswer(entry, parse, created);
  if (immediate !== null) return { answer: immediate };
  if (typeof created.taskId !== "string" && typeof created.taskId !== "number") {
    throw new ProviderError("bad_response", `${entry.id} /createTask: no taskId in the answer`);
  }
  const taskId = created.taskId;
  const deadline = startMs + run.answerTimeoutMs;
  for (;;) {
    const remaining = deadline - run.clock.now().getTime();
    if (remaining <= 0) throw new ProviderError("answer_timeout", `${entry.id}: no answer for task ${taskId} within ${run.answerTimeoutMs} ms`);
    await run.clock.sleep(Math.min(entry.pollMs, remaining), run.signal);
    const result = await call(entry, "/getTaskResult", { clientKey: key, taskId }, run.http, run.signal);
    const answer = readyAnswer(entry, parse, result);
    if (answer !== null) return { taskId, answer };
  }
}

/** The account balance in the provider's currency. */
export async function getBalance(entry: CreateTaskProvider, key: string, http: PostJson, signal: AbortSignal): Promise<number> {
  const body = await call(entry, "/getBalance", { clientKey: key }, http, signal);
  if (typeof body.balance !== "number" || !Number.isFinite(body.balance)) {
    throw new ProviderError("bad_response", `${entry.id} /getBalance: no numeric balance in the answer`);
  }
  return body.balance;
}

/** Report a wrong answer, when the entry has a report call; false when it has none. */
export async function reportIncorrect(entry: CreateTaskProvider, key: string, taskId: string | number, http: PostJson, signal: AbortSignal): Promise<boolean> {
  if (!entry.reportIncorrect) return false;
  await call(entry, entry.reportIncorrect, { clientKey: key, taskId }, http, signal);
  return true;
}
