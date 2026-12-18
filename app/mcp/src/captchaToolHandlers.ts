// captcha_state and solve_captcha (captcha-solvers spec 2.11, D9; puzzle mode
// spec 2.7 adds covering and mode). Both call the
// core solver service with the resolved profile and tab. The dispatcher runs
// them outside the tab lane: the service takes the lane for each gesture, the
// same lane the watcher uses, so a run never waits on itself.

import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { CaptchaStateEntry, SolveCaptchaResult, SolverEntryRef, SolverId, SolverKind, TabId } from "@antidetect/contracts";
import { SOLVE_CAPTCHA_TIMEOUT_MS, SOLVE_CAPTCHA_TIMEOUT_MS_MAX, SOLVE_CAPTCHA_TIMEOUT_MS_MIN } from "@antidetect/contracts";
import { optionalInteger, type ToolArgs } from "./toolArgs.ts";
import { jsonResult, ToolArgumentError } from "./toolResults.ts";

// The fields of a detected challenge that the tool returns. The core challenge has more.
export interface DetectedCaptcha {
  kind: SolverKind;
  frameId?: string;
  host: string;
  siteKey?: string;
  coveredBy: SolverId[];
  covering: SolverEntryRef[];
}

// The core implements this with its solver service; the MCP package never detects or solves.
export interface CaptchaSolverPort {
  state(profileId: string, tabId: TabId): Promise<DetectedCaptcha[]>;
  solveNow(profileId: string, tabId: TabId, timeoutMs: number): Promise<SolveCaptchaResult>;
}

export type CaptchaToolHandler = (port: CaptchaSolverPort, profileId: string, tab: TabId, args: ToolArgs) => Promise<CallToolResult>;

function stateEntry(found: DetectedCaptcha): CaptchaStateEntry {
  return {
    kind: found.kind,
    frameId: found.frameId ?? null,
    host: found.host,
    siteKey: found.siteKey ?? null,
    coveredBy: [...found.coveredBy],
    covering: found.covering.map(({ id, mode }) => ({ id, mode })),
  };
}

function solveTimeout(args: ToolArgs): number {
  const timeoutMs = optionalInteger(args, "timeoutMs", SOLVE_CAPTCHA_TIMEOUT_MS_MIN) ?? SOLVE_CAPTCHA_TIMEOUT_MS;
  if (timeoutMs > SOLVE_CAPTCHA_TIMEOUT_MS_MAX) {
    throw new ToolArgumentError(`timeoutMs must be at most ${SOLVE_CAPTCHA_TIMEOUT_MS_MAX}; got ${timeoutMs}`);
  }
  return timeoutMs;
}

export const captchaToolHandlers: Readonly<Record<string, CaptchaToolHandler>> = {
  captcha_state: async (port, profileId, tab) => {
    const found = await port.state(profileId, tab);
    return jsonResult({ challenges: found.map(stateEntry) });
  },
  solve_captcha: async (port, profileId, tab, args) => jsonResult(await port.solveNow(profileId, tab, solveTimeout(args))),
};
