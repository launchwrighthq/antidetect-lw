// The tool call that Locator, Frame, Capture and the waits run on, and checks of its results.
// Session runs a tool over POST /api/profiles/:id/tools/:name; FakeSession runs it on scripted
// state. waitMs is the longest wait the tool runs in the daemon, so the HTTP call allows for it.

import { inspect } from "node:util";
import { AntidetectError, EvaluateError } from "./errors.ts";
import type { FileInput } from "./uploads.ts";
import { isRecord } from "./values.ts";

export type ToolArgs = Record<string, unknown>;

export interface ToolDriver {
  readonly profileId: string;
  _tool(name: string, args: ToolArgs, waitMs?: number): Promise<unknown>;
  _uploadPaths(files: readonly FileInput[]): Promise<string[]>;
}

/** The args without the keys whose value is undefined or null. */
export function withoutNone(args: ToolArgs): ToolArgs {
  return Object.fromEntries(Object.entries(args).filter(([, value]) => value !== undefined && value !== null));
}

/** result[key]. A result that is not an object with key throws bad_result. */
export function field<T = unknown>(result: unknown, key: string, tool: string): T {
  if (!isRecord(result) || !(key in result)) throw badResult(tool, result);
  return result[key] as T;
}

export function badResult(tool: string, result: unknown): AntidetectError {
  const shown = inspect(result, { depth: 4, breakLength: Infinity }).slice(0, 200);
  return new AntidetectError("bad_result", `${tool} returned ${shown}`, null);
}

/** The JSON value of an evaluate answer. A script that threw throws EvaluateError. */
export function evaluateValue(tool: string, result: unknown): unknown {
  if (!isRecord(result) || typeof result.ok !== "boolean") throw badResult(tool, result);
  if (!result.ok) throw new EvaluateError("evaluate_error", String(result.error || "the page script threw"), null);
  return result.json;
}

export const CURSOR_LIMIT = 2000;

/** Every entry of a cursor read (engine-ipc.md, Cursor reads) with seq above since. */
export async function readAfter<T>(driver: ToolDriver, tool: string, key: string, since?: number): Promise<T[]> {
  const entries: T[] = [];
  let cursor = since;
  for (;;) {
    const result = await driver._tool(tool, withoutNone({ since: cursor, limit: CURSOR_LIMIT }));
    const page = field<T[]>(result, key, tool);
    entries.push(...page);
    if (page.length < CURSOR_LIMIT) return entries;
    cursor = field<number>(result, "cursor", tool);
  }
}
