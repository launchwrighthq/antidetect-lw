// The captcha members of a page (captcha-solvers spec 2.11, captcha puzzle mode spec 2.7).

import { field, type ToolDriver } from "./driver.ts";
import type { CaptchaStateEntry, SolveCaptchaResult } from "./types/results.ts";

// SOLVE_CAPTCHA_TIMEOUT_MS of contracts/src/mcpCaptchaTools.ts.
export const SOLVE_CAPTCHA_TIMEOUT_MS = 300000;

/** The captchas on the tab now, each with the usable solvers and chain entries in chain order. It never clicks. */
export async function captchaState(driver: ToolDriver): Promise<CaptchaStateEntry[]> {
  return field<CaptchaStateEntry[]>(await driver._tool("captcha_state", {}), "challenges", "captcha_state");
}

/**
 * Run the solver chain once on the tab, also with automatic solving off. The result names the
 * solver and the mode (token or puzzle) of the entry that ran. A provider receives the page URL,
 * the site key and captcha images.
 */
export async function solveCaptcha(driver: ToolDriver, timeoutMs: number): Promise<SolveCaptchaResult> {
  const result = await driver._tool("solve_captcha", { timeoutMs }, timeoutMs);
  field(result, "outcome", "solve_captcha");
  return result as SolveCaptchaResult;
}
