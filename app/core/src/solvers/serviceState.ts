// The 2.5 marks of one service, shared by its token and puzzle entries
// (captcha puzzle mode spec 2.8, D9): a key error makes the service
// unavailable until the key changes or Test runs, and a rate limit pauses it.
// A refused task type stays a mark of the entry that sent it.

import { createHash } from "node:crypto";
import type { ProviderId } from "@antidetect/contracts";
import { providerNextStep, RATE_LIMIT_PAUSE_MS } from "./providers/providerErrors.ts";

export interface ServiceState {
  readonly id: ProviderId;
  /** Record a provider error code of a try or a Test. */
  noteError(code: string, key: string, nowMs: number): void;
  /** True when the service is unavailable or paused for this key now. A new key clears the unavailable mark. */
  blocked(key: string, nowMs: number): boolean;
  /** Test clears the unavailable mark. */
  clear(): void;
  unavailableCode(): string | null;
}

function fingerprint(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

export function createServiceState(id: ProviderId): ServiceState {
  let unavailable: { code: string; keyPrint: string } | null = null;
  let pauseUntilMs = 0;
  return {
    id,
    noteError(code, key, nowMs) {
      const step = providerNextStep(code);
      if (step === "unavailable") unavailable = { code, keyPrint: fingerprint(key) };
      if (step === "rate-limit") pauseUntilMs = nowMs + RATE_LIMIT_PAUSE_MS;
    },
    blocked(key, nowMs) {
      if (unavailable && unavailable.keyPrint !== fingerprint(key)) unavailable = null;
      return unavailable !== null || nowMs < pauseUntilMs;
    },
    clear() {
      unavailable = null;
    },
    unavailableCode: () => unavailable?.code ?? null,
  };
}
