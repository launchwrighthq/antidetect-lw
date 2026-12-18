// The createTask body of one challenge (spec 2.7, D5): the task type with or without
// a proxy, the common fields per kind, the proxy fields in the entry's format and the
// answer field of a ready task. A task never carries a cookie.

import type { SolverKind, SolverSettings } from "@antidetect/contracts";
import type { Challenge, ProviderAnswer, ProviderTaskTypes, SolverProxy } from "../types.ts";
import { ProviderError } from "./providerErrors.ts";
import type { CreateTaskProvider } from "./registry.ts";

export type TaskPlan = { ok: true; type: string; proxy: SolverProxy | undefined } | { ok: false; reason: "kind" | "no-proxy" };

export function taskTypesFor(entry: CreateTaskProvider, challenge: Pick<Challenge, "kind" | "options">): ProviderTaskTypes | undefined {
  if (challenge.kind === "recaptcha-v2" && challenge.options.enterprise) return entry.recaptchaEnterprise;
  return entry.tasks[challenge.kind];
}

// A provider can only log in to a proxy with a host, a port and a login (2.7).
function fixedProxy(proxy: SolverProxy | undefined): SolverProxy | undefined {
  return proxy && proxy.host && proxy.port > 0 && proxy.login ? proxy : undefined;
}

export function planTask(
  entry: CreateTaskProvider,
  challenge: Pick<Challenge, "kind" | "options">,
  settings: Pick<SolverSettings, "solveThroughProxy">,
  proxy: SolverProxy | undefined,
): TaskPlan {
  const types = taskTypesFor(entry, challenge);
  if (!types || (!types.proxyless && !types.withProxy)) return { ok: false, reason: "kind" };
  const upstream = settings.solveThroughProxy ? fixedProxy(proxy) : undefined;
  if (upstream && types.withProxy) return { ok: true, type: types.withProxy, proxy: upstream };
  if (types.proxyless) return { ok: true, type: types.proxyless, proxy: undefined };
  return { ok: false, reason: "no-proxy" };
}

export function proxyFields(format: CreateTaskProvider["proxyFormat"], proxy: SolverProxy): Record<string, unknown> {
  if (format === "capsolver-string") {
    return { proxy: `${proxy.scheme}:${proxy.host}:${proxy.port}:${proxy.login ?? ""}:${proxy.password ?? ""}` };
  }
  const fields: Record<string, unknown> = { proxyType: proxy.scheme, proxyAddress: proxy.host, proxyPort: proxy.port, proxyLogin: proxy.login };
  if (proxy.password !== undefined) fields.proxyPassword = proxy.password;
  return fields;
}

function turnstileFields(style: CreateTaskProvider["turnstileOptions"], challenge: Challenge): Record<string, unknown> {
  const { action, cdata } = challenge.options;
  const pairs: [string, string | undefined][] =
    style === "action-data" ? [["action", action], ["data", cdata]] : [["action", action], ["cdata", cdata]];
  const present = Object.fromEntries(pairs.filter((pair): pair is [string, string] => pair[1] !== undefined));
  if (style !== "metadata") return present;
  return Object.keys(present).length > 0 ? { metadata: present } : {};
}

function needSiteKey(challenge: Challenge): string {
  if (!challenge.siteKey) throw new ProviderError("challenge_incomplete", `the ${challenge.kind} challenge on ${challenge.host} has no site key`);
  return challenge.siteKey;
}

function kindFields(entry: CreateTaskProvider, challenge: Challenge, imageBase64: string | undefined): Record<string, unknown> {
  const { options } = challenge;
  switch (challenge.kind) {
    case "turnstile":
      return { websiteURL: challenge.pageUrl, websiteKey: needSiteKey(challenge), ...turnstileFields(entry.turnstileOptions, challenge) };
    case "cloudflare-challenge":
      return { websiteURL: challenge.pageUrl };
    case "recaptcha-v2":
      return { websiteURL: challenge.pageUrl, websiteKey: needSiteKey(challenge), ...(options.invisible ? { isInvisible: true } : {}) };
    case "arkose":
      return {
        websiteURL: challenge.pageUrl,
        websitePublicKey: needSiteKey(challenge),
        ...(options.arkoseSubdomain ? { funcaptchaApiJSSubdomain: options.arkoseSubdomain } : {}),
        ...(options.arkoseBlob ? { data: JSON.stringify({ blob: options.arkoseBlob }) } : {}),
      };
    case "image-text":
      if (!imageBase64) throw new ProviderError("challenge_incomplete", `the image captcha on ${challenge.host} has no image`);
      return { body: imageBase64 };
    default:
      throw new ProviderError("ERROR_TASK_NOT_SUPPORTED", `${entry.id} has no task for ${challenge.kind}`);
  }
}

/** The task object of createTask; a proxy plan adds the proxy fields and the profile's user agent. */
export function buildTask(
  entry: CreateTaskProvider,
  challenge: Challenge,
  plan: Extract<TaskPlan, { ok: true }>,
  userAgent: string,
  imageBase64?: string,
): Record<string, unknown> {
  const task: Record<string, unknown> = { type: plan.type, ...kindFields(entry, challenge, imageBase64) };
  if (plan.proxy) Object.assign(task, proxyFields(entry.proxyFormat, plan.proxy), { userAgent });
  return task;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringField(solution: Record<string, unknown>, field: string, kind: SolverKind): string {
  const value = solution[field];
  if (typeof value !== "string" || value.length === 0) throw new ProviderError("answer_incomplete", `the ${kind} answer has no ${field}`);
  return value;
}

/** The answer of a ready task, checked for the field of its kind (2.7, "Answer field"). */
export function parseAnswer(kind: SolverKind, solution: unknown): ProviderAnswer {
  if (!isRecord(solution)) throw new ProviderError("answer_incomplete", `the ${kind} answer has no solution object`);
  switch (kind) {
    case "turnstile":
    case "arkose":
      return { token: stringField(solution, "token", kind) };
    case "recaptcha-v2":
      return { gRecaptchaResponse: stringField(solution, "gRecaptchaResponse", kind) };
    case "image-text":
      return { text: stringField(solution, "text", kind) };
    case "cloudflare-challenge": {
      const cookies = isRecord(solution.cookies) ? solution.cookies : {};
      const clearance = stringField(cookies, "cf_clearance", kind);
      const userAgent = typeof solution.userAgent === "string" ? solution.userAgent : undefined;
      return { cookies: { cf_clearance: clearance }, ...(userAgent ? { userAgent } : {}) };
    }
    default:
      throw new ProviderError("answer_incomplete", `no answer field is known for ${kind}`);
  }
}
