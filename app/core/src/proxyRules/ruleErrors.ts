// The refusals of the proxy rules (tab-and-domain-proxy spec 2.9). No message holds a proxy
// line, a username or a password.

import { PROXY_RULES_MAX, type ProxyRuleErrorCode, type ProxyRuleKind } from "@antidetect/contracts";
import { conflict, HttpError, unprocessable } from "../errors.ts";

export function ruleError(code: ProxyRuleErrorCode, message: string, cause?: unknown): HttpError {
  return unprocessable(message, { code, cause });
}

export function noSuchRule(profileId: string, ruleId: string): HttpError {
  return new HttpError(404, `profile ${profileId} has no proxy rule ${ruleId}`, { code: "no_such_rule" });
}

export function tooManyRules(profileId: string, kind: ProxyRuleKind): HttpError {
  const what = kind === "domain" ? "domain proxy rules" : "tab proxies";
  return ruleError("too_many_rules", `profile ${profileId} holds at most ${PROXY_RULES_MAX} ${what}; remove one first`);
}

// The refusal of one entry of a list, with the entry named first. not_launched is about the
// whole call. shown can shorten the message of the entry.
export function ofEntry(name: string, error: unknown, shown: (message: string) => string = (message) => message): unknown {
  if (name === "" || !(error instanceof HttpError) || error.code === "not_launched") return error;
  const { statusCode, code, fields } = error;
  return new HttpError(statusCode, `${name}: ${shown(error.message)}`, { ...(code === undefined ? {} : { code }), fields, cause: error });
}

export function notLaunched(profileId: string): HttpError {
  return conflict(`profile ${profileId} is not running; launch it first`, { code: "not_launched" });
}

export function noSuchTab(profileId: string, tab: string): HttpError {
  return unprocessable(`profile ${profileId} has no tab ${tab}`, { code: "no_such_tab" });
}

export function engineLacksRules(version: string, cause?: unknown): HttpError {
  return ruleError(
    "engine_lacks_proxy_rules",
    `engine ${version} of this profile cannot route tab and domain proxies; install a newer engine, or remove the proxy rules of the profile`,
    cause,
  );
}

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
