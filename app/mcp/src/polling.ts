// The waits of browser-client spec 2.3 to 2.6. A wait that runs out throws
// ToolError timeout, which the HTTP tool route answers with 408 (D11), and the
// message names the wait.

import { optionalInteger, type ToolArgs } from "./toolArgs.ts";
import { ToolError } from "./toolResults.ts";

export const WAIT_TIMEOUT_MS_DEFAULT = 30000;
export const POLL_INTERVAL_MS = 100;

export class Deadline {
  readonly timeoutMs: number;
  private readonly end: number;

  constructor(timeoutMs: number) {
    this.timeoutMs = timeoutMs;
    this.end = Date.now() + timeoutMs;
  }

  remaining(): number {
    return Math.max(0, this.end - Date.now());
  }

  passed(): boolean {
    return Date.now() >= this.end;
  }

  timeout(what: string): ToolError {
    return new ToolError("timeout", `${what}: timed out after ${this.timeoutMs}ms`);
  }
}

export function deadlineFrom(args: ToolArgs, defaultMs = WAIT_TIMEOUT_MS_DEFAULT): Deadline {
  return new Deadline(optionalInteger(args, "timeoutMs") ?? defaultMs);
}

// read answers undefined while the condition does not hold. The first read
// runs even with no time left, so a state that holds already returns at once.
export async function pollUntil<T>(
  deadline: Deadline,
  what: string,
  read: () => Promise<T | undefined>,
  intervalMs = POLL_INTERVAL_MS,
): Promise<T> {
  for (;;) {
    const value = await read();
    if (value !== undefined) return value;
    if (deadline.passed()) throw deadline.timeout(what);
    await delay(Math.min(intervalMs, deadline.remaining()));
  }
}

export function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// The URL glob of the contract: "*" matches any run of characters, every other
// character is literal, and the glob matches the whole URL.
export function urlGlobMatcher(glob: string): (url: string) => boolean {
  const pattern = glob
    .split("*")
    .map((part) => part.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&"))
    .join(".*");
  const expression = new RegExp(`^${pattern}$`, "s");
  return (url) => expression.test(url);
}
