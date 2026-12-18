// The long poll of the cursor reads readInputEvents and readProfileBarKeys. A
// pending read blocks no other request of the connection.

import { INPUT_WAIT_MAX_MS } from "@antidetect/contracts";
import { EngineRpcError } from "./errors.ts";

// readInputEvents and readProfileBarKeys share the bound of 30000 ms.
export function waitMsOf(value: unknown): number {
  if (value === undefined) return 0;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > INPUT_WAIT_MAX_MS) {
    throw new EngineRpcError("invalid_argument", `waitMs must be 0 to ${INPUT_WAIT_MAX_MS} ms, got ${String(value)}`);
  }
  return value;
}

export class SeqWaits {
  private readonly waiters = new Set<() => void>();

  // Resolves at the first wake where ready() is true, or after waitMs.
  wait(ready: () => boolean, waitMs: number): Promise<void> {
    return new Promise<void>((resolve) => {
      const finish = (): void => {
        clearTimeout(timer);
        this.waiters.delete(check);
        resolve();
      };
      const check = (): void => {
        if (ready()) finish();
      };
      const timer = setTimeout(finish, waitMs);
      this.waiters.add(check);
    });
  }

  wake(): void {
    for (const check of [...this.waiters]) check();
  }
}
