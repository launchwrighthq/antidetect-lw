// Provider errors and the next step of each (spec 2.5). A provider code such as
// ERROR_ZERO_BALANCE passes through as it is; our own codes are lower case.

export class ProviderError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "ProviderError";
    this.code = code;
  }
}

/**
 * unavailable: the solver waits for a new key or the Test button.
 * task-refused: the provider lacks this task type until restart.
 * rate-limit: a failed attempt and a pause for the solver.
 * failed: a failed attempt.
 */
export type ProviderNextStep = "unavailable" | "task-refused" | "rate-limit" | "failed";

// 2Captcha and Anti-Captcha answer a bad key with ERROR_WRONG_USER_KEY or ERROR_KEY_DOES_NOT_EXIST.
const KEY_CODES = new Set(["ERROR_KEY_DENIED_ACCESS", "ERROR_ZERO_BALANCE", "ERROR_WRONG_USER_KEY", "ERROR_KEY_DOES_NOT_EXIST"]);
const TASK_CODES = new Set(["ERROR_TASK_NOT_SUPPORTED", "ERROR_WRONG_TASK_TYPE"]);

export const RATE_LIMIT_PAUSE_MS = 10_000;

export function providerNextStep(code: string): ProviderNextStep {
  if (KEY_CODES.has(code)) return "unavailable";
  if (TASK_CODES.has(code)) return "task-refused";
  if (code === "ERROR_RATE_LIMIT") return "rate-limit";
  return "failed";
}

// Replace each secret in text, so a provider message that echoes a key or a proxy password never reaches a log.
export function redact(text: string, secrets: readonly (string | undefined)[]): string {
  let out = text;
  for (const secret of secrets) {
    if (secret) out = out.split(secret).join("[redacted]");
  }
  return out;
}
