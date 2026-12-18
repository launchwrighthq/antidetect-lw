// The assignProxy planner (bulk-actions spec 2.7, D11). It validates the params
// and parses every line before the first write. Each item calls the single
// updateProfile path (D3). No error, label or stored param holds a line, a
// username or a password (R1).

import { parseProxy, PROXY_ASSIGN_MODES, proxyEndpointLabel, type ParsedProxy, type ProxyAssignMode } from "@antidetect/contracts";
import type { BatchDeps, BatchPlan, PlannedItem } from "./batchPlan.ts";
import { HttpError, unprocessable } from "./errors.ts";
import type { StaticProxyInput } from "./proxyStore.ts";
import { sourceConfigFromInput, type ProviderProxyInput } from "./proxySourceConfig.ts";
import type { ProxyInput } from "./dto.ts";

// A line with no scheme is HTTP (D12).
export function proxyInputFromLine(parsed: ParsedProxy): StaticProxyInput {
  const input: StaticProxyInput = { type: parsed.type ?? "HTTP", host: parsed.host, port: parsed.port };
  if (parsed.username !== undefined) input.username = parsed.username;
  if (parsed.password !== undefined) input.password = parsed.password;
  return input;
}

interface AssignParams {
  mode: ProxyAssignMode;
  lines: string[];
  line: string | null;
  provider: ProviderProxyInput | null;
}

function invalidParams(message: string): HttpError {
  return unprocessable(message, { code: "invalid_params" });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readLines(raw: Record<string, unknown>): string[] {
  const lines = raw.lines;
  if (!Array.isArray(lines) || !lines.every((line) => typeof line === "string")) {
    throw invalidParams("params.lines is not a list of proxy lines; send one string per proxy");
  }
  return lines as string[];
}

function readProvider(raw: Record<string, unknown>): ProviderProxyInput {
  const input = { source: "provider", provider: raw.provider, country: raw.country } as Record<string, unknown>;
  if (raw.lifetimeMinutes !== undefined) input.lifetimeMinutes = raw.lifetimeMinutes;
  try {
    const config = sourceConfigFromInput(input as unknown as ProviderProxyInput);
    return { ...(input as unknown as ProviderProxyInput), country: config.country! };
  } catch (caught) {
    if (caught instanceof HttpError) throw invalidParams(caught.message);
    throw caught;
  }
}

function readParams(params: unknown): AssignParams {
  if (!isRecord(params)) throw invalidParams("params is not an object; send { mode, ... }");
  const mode = params.mode;
  if (typeof mode !== "string" || !(PROXY_ASSIGN_MODES as readonly string[]).includes(mode)) {
    throw invalidParams(`params.mode is ${JSON.stringify(mode)}; use one of ${PROXY_ASSIGN_MODES.join(", ")}`);
  }
  const assign: AssignParams = { mode: mode as ProxyAssignMode, lines: [], line: null, provider: null };
  if (mode === "each" || mode === "roundRobin") assign.lines = readLines(params);
  if (mode === "shared") {
    if (typeof params.line !== "string") throw invalidParams("params.line is missing; send one proxy line");
    assign.line = params.line;
  }
  if (mode === "provider") assign.provider = readProvider(params);
  return assign;
}

// Blank lines are dropped, and a line number counts every line of the list from 1.
function parseLines(lines: string[]): StaticProxyInput[] {
  const inputs: StaticProxyInput[] = [];
  lines.forEach((line, index) => {
    if (line.trim().length === 0) return;
    const result = parseProxy(line);
    if (!result.ok) {
      throw unprocessable(`proxy line ${index + 1} does not parse; check its format`, {
        code: "invalid_proxy_line",
        fields: { line: index + 1 },
      });
    }
    inputs.push(proxyInputFromLine(result.proxy));
  });
  return inputs;
}

// The proxy input of each profile, in profileIds order, and the unused line count.
function pairInputs(assign: AssignParams, count: number): { inputs: Array<ProxyInput | null>; unusedLines: number } {
  if (assign.mode === "none") return { inputs: Array(count).fill(null), unusedLines: 0 };
  if (assign.mode === "provider") return { inputs: Array(count).fill(assign.provider), unusedLines: 0 };
  const parsed = parseLines(assign.mode === "shared" ? [assign.line ?? ""] : assign.lines);
  if (parsed.length === 0) throw invalidParams("no proxy line given; send at least one line");
  if (assign.mode === "shared") return { inputs: Array(count).fill(parsed[0]), unusedLines: 0 };
  if (assign.mode === "each") {
    if (parsed.length < count) {
      throw unprocessable(`${count} profiles need ${count} proxy lines; ${parsed.length} given`, {
        code: "not_enough_proxies",
        fields: { profiles: count, lines: parsed.length },
      });
    }
    return { inputs: parsed.slice(0, count), unusedLines: parsed.length - count };
  }
  return { inputs: Array.from({ length: count }, (_, i) => parsed[i % parsed.length]!), unusedLines: Math.max(0, parsed.length - count) };
}

function labelOf(input: ProxyInput | null): string | null {
  if (input === null || ("source" in input && input.source !== "static")) return null;
  return proxyEndpointLabel(input as StaticProxyInput);
}

function storedParamsOf(assign: AssignParams, unusedLines: number): Record<string, unknown> {
  const stored: Record<string, unknown> = { mode: assign.mode };
  if (assign.provider) {
    stored.provider = assign.provider.provider;
    stored.country = assign.provider.country;
    if (assign.provider.lifetimeMinutes !== undefined) stored.lifetimeMinutes = assign.provider.lifetimeMinutes;
  }
  if (assign.mode === "each" || assign.mode === "roundRobin") stored.unusedLines = unusedLines;
  return stored;
}

export async function planAssignProxy(deps: BatchDeps, profileIds: string[], params: unknown): Promise<BatchPlan> {
  const assign = readParams(params);
  const { inputs, unusedLines } = pairInputs(assign, profileIds.length);
  const items: PlannedItem[] = [];
  for (const [index, profileId] of profileIds.entries()) {
    const proxy = inputs[index]!;
    const profile = await deps.ctx.profiles.get(profileId);
    items.push({
      profileId,
      row: null,
      label: profile?.name ?? profileId,
      proxyLabel: labelOf(proxy),
      run: async () => {
        await deps.api.updateProfile(profileId, { proxy });
        return {};
      },
    });
  }
  return { items, storedParams: storedParamsOf(assign, unusedLines) };
}
