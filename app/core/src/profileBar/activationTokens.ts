// The xdg_activation_v1 token of the last person input on the bar page (one-window spec 2.6, A7).
// The desktop shell posts it just before the page calls a switch, and the core passes it once to
// activateWindow. The token belongs to this desktop and lives a few seconds, so it stays in
// process memory (instance-agnostic).

import { unprocessable } from "../errors.ts";

// A token older than this is not used (spec 2.6).
export const ACTIVATION_TOKEN_TTL_MS = 5000;
// A switch from a bar route on a Wayland desktop that is not KDE waits this long for the token.
export const ACTIVATION_TOKEN_WAIT_MS = 300;
export const ACTIVATION_TOKEN_MAX_LENGTH = 256;

export interface ActivationTokens {
  put(token: string): void;
  // The fresh token, once. Undefined when none is fresh.
  take(): string | undefined;
  // Answers at once when a token is fresh, else at the next put or after waitMs.
  waitFor(waitMs: number): Promise<void>;
}

export function checkedToken(token: unknown): string {
  if (typeof token === "string" && token.length > 0 && token.length <= ACTIVATION_TOKEN_MAX_LENGTH) return token;
  throw unprocessable(`token must be a string of 1 to ${ACTIVATION_TOKEN_MAX_LENGTH} characters; send { "token": "<xdg_activation_v1 token>" }`, {
    code: "invalid_token",
  });
}

export function createActivationTokens(now: () => number = Date.now): ActivationTokens {
  let held: { token: string; at: number } | null = null;
  const waiters = new Set<() => void>();

  function fresh(): string | undefined {
    if (held !== null && now() - held.at > ACTIVATION_TOKEN_TTL_MS) held = null;
    return held?.token;
  }

  return {
    put(token) {
      held = { token, at: now() };
      for (const wake of [...waiters]) wake();
    },
    take() {
      const token = fresh();
      held = null;
      return token;
    },
    waitFor(waitMs) {
      if (fresh() !== undefined || waitMs <= 0) return Promise.resolve();
      return new Promise((resolve) => {
        const wake = () => {
          clearTimeout(timer);
          waiters.delete(wake);
          resolve();
        };
        const timer = setTimeout(wake, waitMs);
        waiters.add(wake);
      });
    },
  };
}
