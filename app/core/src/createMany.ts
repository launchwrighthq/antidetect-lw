// The createMany planner of "Create several" (bulk-actions spec 2.11, D17, D18).
// N names come from one pattern with `{n}`, which starts by default at the next
// free number. Every proxy line parses before the first write (2.7 rule 1).

import {
  BATCH_MAX_ITEMS,
  LOCALES,
  NOTES_MAX_CHARS,
  PROFILE_NAME_MAX_CHARS,
  hasNumberSlot,
  nextFreeNumber,
  patternName,
} from "@antidetect/contracts";
import type { BatchDeps, BatchPlan, PlannedItem } from "./batchPlan.ts";
import { CreateExecutor, proxyFromLine } from "./createItem.ts";
import {
  dealDepsFor,
  DeviceDealer,
  matchDevices,
  parseDeviceRule,
  ruleText,
  settingPoolMessage,
  shortfallWarning,
  type DeviceRule,
} from "./deviceDeal.ts";
import type { ProxyInput } from "./dto.ts";
import { HttpError, unprocessable } from "./errors.ts";
import { sourceConfigFromInput, type ProviderProxyInput } from "./proxySourceConfig.ts";

type GroupParam = { groupId: string } | { groupName: string } | null;

interface ProxyPlan {
  // The proxy of item i, with its endpoint label.
  at(index: number): { input: ProxyInput; label: string | null } | null;
  stored: Record<string, unknown>;
}

function invalid(message: string): HttpError {
  return unprocessable(message, { code: "invalid_params" });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readCount(value: unknown): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) throw invalid(`count is ${JSON.stringify(value)}; use a whole number from 1 to ${BATCH_MAX_ITEMS}`);
  if (value > BATCH_MAX_ITEMS) {
    throw new HttpError(413, `count is ${value}; one batch takes ${BATCH_MAX_ITEMS} at most`, { code: "too_many_items", fields: { count: value, limit: BATCH_MAX_ITEMS } });
  }
  return value;
}

function readOptionalString(params: Record<string, unknown>, key: string): string | null {
  const value = params[key];
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string") throw invalid(`${key} is not a string`);
  return value;
}

function readGroup(value: unknown): GroupParam {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value === "string") return { groupName: value.trim() };
  if (isRecord(value) && typeof value.groupId === "string") return { groupId: value.groupId };
  if (isRecord(value) && typeof value.groupName === "string" && value.groupName.trim() !== "") return { groupName: value.groupName.trim() };
  throw invalid("group is a group name, {groupId} or {groupName}");
}

// A rule text such as "os=Windows chrome=141", or {id} or {os, class, chrome, freshness}.
function readDeviceRule(value: unknown): DeviceRule {
  if (value === undefined || value === null) return { kind: "random" };
  if (isRecord(value) && typeof value.id === "string") return { kind: "id", id: value.id };
  const text = isRecord(value)
    ? Object.entries(value).filter(([, setting]) => setting !== undefined && setting !== null && setting !== "").map(([key, setting]) => `${key}=${String(setting)}`).join(" ")
    : value;
  if (typeof text !== "string") throw invalid("device is a rule text, {id} or a filter object");
  const parsed = parseDeviceRule(text);
  if (!parsed.ok) throw invalid(parsed.message);
  return parsed.rule;
}

function readLocale(value: string | null): string | null {
  if (value === null) return null;
  const locale = LOCALES.find((entry) => entry.id.toLowerCase() === value.toLowerCase());
  if (!locale) throw invalid(`locale "${value}" is not a locale of the app, such as en-US`);
  return locale.id;
}

function readLines(value: unknown): Array<{ number: number; text: string }> {
  const lines = typeof value === "string" ? value.split(/\r?\n/) : value;
  if (!Array.isArray(lines) || lines.some((line) => typeof line !== "string")) throw invalid("proxy.lines is a list of proxy lines");
  return (lines as string[]).map((text, index) => ({ number: index + 1, text: text.trim() })).filter((line) => line.text !== "");
}

function linePlan(mode: "each" | "roundRobin", value: unknown, count: number): ProxyPlan {
  const parsed = readLines(value).map((line) => {
    const result = proxyFromLine(line.text);
    if (!result.ok) {
      throw unprocessable(`proxy line ${line.number} does not parse: ${result.reason}`, { code: "invalid_proxy_line", fields: { line: line.number } });
    }
    return result;
  });
  if (parsed.length === 0) throw invalid(`proxy mode ${mode} needs at least one line`);
  if (mode === "each" && parsed.length < count) {
    throw unprocessable(`${parsed.length} proxy lines for ${count} profiles; mode each needs one line per profile`, {
      code: "not_enough_proxies",
      fields: { lines: parsed.length, profiles: count },
    });
  }
  const used = mode === "each" ? count : Math.min(count, parsed.length);
  return {
    at: (index) => {
      const line = parsed[index % parsed.length]!;
      return { input: line.input, label: line.label };
    },
    stored: { mode, lines: parsed.length, unusedLines: parsed.length - used },
  };
}

function providerPlan(proxy: Record<string, unknown>): ProxyPlan {
  const input = { source: "provider", provider: proxy.provider, country: proxy.country } as ProviderProxyInput;
  if (proxy.lifetimeMinutes !== undefined) input.lifetimeMinutes = proxy.lifetimeMinutes as number;
  try {
    sourceConfigFromInput(input);
  } catch (error) {
    throw invalid(error instanceof Error ? error.message : String(error));
  }
  const { provider, country, lifetimeMinutes } = input;
  return { at: () => ({ input, label: null }), stored: { mode: "provider", provider, country, lifetimeMinutes: lifetimeMinutes ?? null } };
}

function readProxy(value: unknown, count: number): ProxyPlan | null {
  if (value === undefined || value === null) return null;
  if (!isRecord(value)) throw invalid('proxy is {mode: "none"}, {mode: "each" or "roundRobin", lines} or {mode: "provider", provider, country}');
  if (value.mode === "none") return null;
  if (value.mode === "each" || value.mode === "roundRobin") return linePlan(value.mode, value.lines, count);
  if (value.mode === "provider") return providerPlan(value);
  throw invalid(`proxy.mode is ${JSON.stringify(value.mode)}; use none, each, roundRobin or provider`);
}

export async function planCreateMany(deps: BatchDeps, params: unknown): Promise<BatchPlan> {
  if (!isRecord(params)) throw invalid("createMany takes params {count, namePattern, ...}");
  const count = readCount(params.count);
  const pattern = readOptionalString(params, "namePattern");
  if (pattern === null || !hasNumberSlot(pattern)) throw invalid('namePattern must hold {n}, such as "Profile {n}"');
  const start = params.startNumber ?? nextFreeNumber(pattern, (await deps.ctx.profiles.list()).map((profile) => profile.name));
  if (typeof start !== "number" || !Number.isInteger(start) || start < 1) throw invalid(`startNumber is ${JSON.stringify(start)}; use a whole number of 1 or more`);
  const last = start + count - 1;
  if (patternName(pattern, last, last).length > PROFILE_NAME_MAX_CHARS) throw invalid(`a name of the pattern is longer than ${PROFILE_NAME_MAX_CHARS} characters`);
  const group = readGroup(params.group);
  if (group && "groupId" in group && !(await deps.api.listGroups()).some((entry) => entry.id === group.groupId)) {
    throw invalid(`no group has the id ${group.groupId}`);
  }
  const rule = readDeviceRule(params.device);
  const spread = params.spread === undefined ? true : params.spread;
  if (typeof spread !== "boolean") throw invalid("spread is true or false");
  const locale = readLocale(readOptionalString(params, "locale"));
  const notes = readOptionalString(params, "notes");
  if (notes !== null && notes.length > NOTES_MAX_CHARS) throw invalid(`notes have ${notes.length} characters; the limit is ${NOTES_MAX_CHARS}`);
  const proxy = readProxy(params.proxy, count);

  const devices = await dealDepsFor(deps.ctx);
  const match = matchDevices(devices, rule);
  if (match.fitting.length + match.shortfall.length === 0) {
    throw invalid(rule.kind === "id" ? `no device has the id ${rule.id}` : (settingPoolMessage(devices, rule) ?? `no complete device matches "${ruleText(rule)}"`));
  }
  const dealer = new DeviceDealer(devices, spread);
  const executor = new CreateExecutor(deps);
  const items: PlannedItem[] = [];
  for (let index = 0; index < count; index++) {
    const name = patternName(pattern, start + index, last);
    const device = dealer.deal(rule);
    const assigned = proxy?.at(index) ?? null;
    items.push({
      profileId: null,
      row: null,
      label: name,
      proxyLabel: assigned?.label ?? null,
      run: () =>
        executor.run({
          name,
          deviceProfileId: device.deviceProfileId,
          groupName: group && "groupName" in group ? group.groupName : null,
          groupId: group && "groupId" in group ? group.groupId : null,
          notes,
          proxy: assigned?.input ?? null,
          locale,
          tags: [],
          startPages: [],
          cookiesFile: null,
          warning: device.shortfalls.length > 0 ? shortfallWarning(device.deviceProfileId, device.shortfalls) : null,
        }),
    });
  }
  return {
    items,
    storedParams: { count, namePattern: pattern, startNumber: start, group, device: ruleText(rule), spread, locale, notes, proxy: proxy?.stored ?? { mode: "none" } },
  };
}
