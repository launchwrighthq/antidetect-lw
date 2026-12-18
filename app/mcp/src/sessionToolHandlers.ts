// Cookie write and dialog tools (browser-client spec 2.7, D7, D8). Each maps
// to one engine method of the browser process; no page script runs.

import type { CookieInput, CookiePartitionKey, CookieSameSite, DialogAction } from "@antidetect/contracts";
import type { ToolHandler } from "./engineController.ts";
import { cursorParams } from "./pageToolHandlers.ts";
import { compact, optionalEnum, optionalInteger, optionalString, type ToolArgs } from "./toolArgs.ts";
import { jsonResult, ToolArgumentError } from "./toolResults.ts";

const DIALOG_ACTIONS: readonly DialogAction[] = ["accept", "dismiss", "show"];
const SAME_SITE: readonly CookieSameSite[] = ["Strict", "Lax", "None", "Unspecified"];
const COOKIE_FIELDS = new Set(["name", "value", "url", "domain", "path", "expires", "httpOnly", "secure", "sameSite", "partitionKey"]);

// The CHIPS key of cookie-import-export spec 2.4. The engine checks the site itself.
function partitionKey(value: unknown, at: string): CookiePartitionKey | undefined {
  if (value === undefined) return undefined;
  const fields = typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
  const topLevelSite = fields?.["topLevelSite"];
  const hasCrossSiteAncestor = fields?.["hasCrossSiteAncestor"];
  const exact = fields !== undefined && Object.keys(fields).length === 2;
  if (!exact || typeof topLevelSite !== "string" || typeof hasCrossSiteAncestor !== "boolean") {
    throw new ToolArgumentError(`${at}.partitionKey must be { topLevelSite: string, hasCrossSiteAncestor: boolean }`);
  }
  return { topLevelSite, hasCrossSiteAncestor };
}

function cookieInput(value: unknown, index: number): CookieInput {
  const at = `cookies[${index}]`;
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new ToolArgumentError(`${at} must be an object`);
  const fields = value as Record<string, unknown>;
  const extra = Object.keys(fields).find((key) => !COOKIE_FIELDS.has(key));
  if (extra !== undefined) throw new ToolArgumentError(`${at} has an unknown field ${extra}`);
  const cookie = compact({
    name: optionalString(fields, "name"),
    value: optionalString(fields, "value"),
    url: optionalString(fields, "url"),
    domain: optionalString(fields, "domain"),
    path: optionalString(fields, "path"),
    expires: fields["expires"] as number | undefined,
    httpOnly: fields["httpOnly"] as boolean | undefined,
    secure: fields["secure"] as boolean | undefined,
    sameSite: optionalEnum(fields, "sameSite", SAME_SITE),
    partitionKey: partitionKey(fields["partitionKey"], at),
  });
  if (cookie.name === undefined || cookie.value === undefined) throw new ToolArgumentError(`${at} needs a name and a value`);
  if (cookie.url === undefined && cookie.domain === undefined) throw new ToolArgumentError(`${at} needs a url or a domain`);
  if (cookie.expires !== undefined && typeof cookie.expires !== "number") throw new ToolArgumentError(`${at}.expires must be a number`);
  for (const flag of ["httpOnly", "secure"] as const) {
    if (cookie[flag] !== undefined && typeof cookie[flag] !== "boolean") throw new ToolArgumentError(`${at}.${flag} must be a boolean`);
  }
  return cookie as CookieInput;
}

function cookieInputs(args: ToolArgs): CookieInput[] {
  const cookies = args["cookies"];
  if (!Array.isArray(cookies) || cookies.length === 0) throw new ToolArgumentError("cookies must be a non-empty array");
  return cookies.map(cookieInput);
}

export const sessionToolHandlers: Readonly<Record<string, ToolHandler>> = {
  set_cookies: async (controller, args) => jsonResult(await controller.call("setCookies", { cookies: cookieInputs(args) })),
  clear_cookies: async (controller, args) => {
    const params = compact({ domain: optionalString(args, "domain"), name: optionalString(args, "name") });
    return jsonResult(await controller.call("clearCookies", params));
  },
  set_dialog_policy: async (controller, args) => {
    const action = optionalEnum(args, "action", DIALOG_ACTIONS);
    if (action === undefined) throw new ToolArgumentError("action must be one of accept, dismiss, show");
    const policy = compact({
      action,
      promptText: optionalString(args, "promptText"),
      minDelayMs: optionalInteger(args, "minDelayMs"),
      maxDelayMs: optionalInteger(args, "maxDelayMs"),
    });
    if (policy.minDelayMs !== undefined && policy.maxDelayMs !== undefined && policy.minDelayMs > policy.maxDelayMs) {
      throw new ToolArgumentError("minDelayMs must not be above maxDelayMs");
    }
    return jsonResult(await controller.call("setDialogPolicy", policy));
  },
  read_dialogs: async (controller, args) => jsonResult(await controller.call("readDialogs", cursorParams(args))),
};
