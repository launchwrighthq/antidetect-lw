// The captcha tools of captcha-solvers spec 2.11 (D9). Both call the core solver
// service. captcha_state only reads the page. solve_captcha runs the solver chain
// once with the app's attempt settings, also when automatic solving is off.

import type { McpToolDefinition } from "./mcpSchema.ts";

export const SOLVE_CAPTCHA_TIMEOUT_MS = 300000;
export const SOLVE_CAPTCHA_TIMEOUT_MS_MAX = 900000;
export const SOLVE_CAPTCHA_TIMEOUT_MS_MIN = 1000;

export const captchaTools: readonly McpToolDefinition[] = [
  {
    name: "captcha_state",
    description:
      "List the captchas the detector sees on the tab now. Returns { challenges }: each with kind, frameId (null for a top-frame captcha), host, siteKey (or null), coveredBy (the ids of the usable solvers, each once, in chain order) and covering (the usable chain entries in chain order, each { id, mode } with mode token or puzzle). An empty coveredBy means no solver covers it. Reads only; it never clicks.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "solve_captcha",
    description:
      "Run the captcha solver chain once on the tab, with the app's attempt settings, also when automatic solving is off. " +
      "Returns { outcome, kind, solverId, mode, attempts, errorCode }. outcome is solved, failed, gone (no captcha, or it went away; kind is null when none was there), skipped or no-solver (no usable solver covers the kind). " +
      "mode is the mode of the chain entry that ran: token (a service returns a token) or puzzle (the profile's browser clicks the puzzle); null when no solver ran. " +
      "A provider receives the page URL, the site key and captcha images.",
    inputSchema: {
      type: "object",
      properties: {
        timeoutMs: {
          type: "integer",
          minimum: SOLVE_CAPTCHA_TIMEOUT_MS_MIN,
          maximum: SOLVE_CAPTCHA_TIMEOUT_MS_MAX,
          description: `The longest time the whole chain may run, in milliseconds. Default ${SOLVE_CAPTCHA_TIMEOUT_MS}. When it runs out, the chain stops after its current step with outcome failed and errorCode timeout.`,
        },
      },
      additionalProperties: false,
    },
  },
];
