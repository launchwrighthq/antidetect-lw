// The dry run of POST /api/proxy-scripts/:id/test (spec 2026-11-19-programmable-proxy
// 2.9). testScript runs acquire and one FindProxyForURL call. With check: true, a
// second acquire gives a lease with credentials, and the proxy check runs through
// it. The answer never holds a username or a password. With a gate in the request or
// in meta.gate, the check also runs the exit gate (exit gate 2.5).

import {
  createScriptSource,
  leaseToProxyConfig,
  resolveGate,
  testScript,
  type GateConfig,
  type GateReport,
  type GateRunDeps,
  type Lease,
  type ProxyChecker,
  type ScriptTestResult,
  type SecretReader,
} from "@antidetect/proxy";
import { badRequest } from "./errors.ts";
import type { ProbeIdentity } from "./launchDevice.ts";
import { runGateCheck } from "./proxyGate.ts";
import { readGateInput } from "./proxySourceConfig.ts";
import { checkResultDto } from "./proxyChecker.ts";
import type { ProxyCheckResult } from "./dto.ts";

type ScriptTestLease = NonNullable<ScriptTestResult["lease"]>;

export interface ScriptTestRequest {
  country?: string;
  params?: Record<string, unknown>;
  check?: boolean;
  // Overrides the script's meta.gate for this test.
  gate?: GateConfig;
}

export interface ScriptTestDto {
  lease: ScriptTestLease | null;
  route: string | null;
  logs: string[];
  check: ProxyCheckResult | null;
  gate: GateReport | null;
  error: string | null;
}

interface TestInput {
  scriptId: string;
  source: string;
  secrets: SecretReader;
  checker: ProxyChecker;
  identity: ProbeIdentity;
  gateRun: GateRunDeps;
}

function readRequest(body: unknown): ScriptTestRequest {
  if (body === undefined || body === null) return {};
  if (typeof body !== "object" || Array.isArray(body)) throw badRequest("the test body is not an object; send { country?, params?, check? }");
  const raw = body as Record<string, unknown>;
  const request: ScriptTestRequest = {};
  if (raw.country !== undefined) {
    if (typeof raw.country !== "string" || !/^[A-Za-z]{2}$/.test(raw.country)) {
      throw badRequest(`country is ${JSON.stringify(raw.country)}; send a 2-letter ISO code such as US`);
    }
    request.country = raw.country.toUpperCase();
  }
  if (raw.params !== undefined) {
    if (typeof raw.params !== "object" || raw.params === null || Array.isArray(raw.params)) {
      throw badRequest("params is not an object; send a JSON object");
    }
    request.params = { ...(raw.params as Record<string, unknown>) };
  }
  if (raw.check !== undefined) {
    if (typeof raw.check !== "boolean") throw badRequest(`check is ${JSON.stringify(raw.check)}; send true or false`);
    request.check = raw.check;
  }
  const gate = readGateInput(raw.gate, "gate");
  if (gate !== null) request.gate = gate;
  return request;
}

function visibleLease(lease: Lease): ScriptTestLease {
  return { type: lease.type, host: lease.host, port: lease.port, country: lease.country ?? null, expiresAt: lease.expiresAt ?? null };
}

async function checkThroughLease(input: TestInput, request: ScriptTestRequest): Promise<Partial<ScriptTestDto>> {
  const source = await createScriptSource({ id: input.scriptId, source: input.source, secrets: input.secrets, params: request.params ?? {} });
  try {
    const lease = await source.acquire({ profileId: "script-test", params: {}, ...(request.country ? { country: request.country } : {}) });
    const result = await input.checker.check(leaseToProxyConfig(lease));
    const gate = resolveGate(request.gate, source.meta?.gate);
    if (gate === null || !result.reachable) return { lease: visibleLease(lease), check: checkResultDto(result) };
    const gateInput = { exitIp: result.exitIp ?? null, intel: result.intel ?? null, ...input.identity };
    const report = await runGateCheck(gate, lease, gateInput, input.gateRun, (r, intel) => source.accept(r, intel));
    return { lease: visibleLease(lease), check: checkResultDto(result), gate: report };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  } finally {
    source.dispose();
  }
}

export async function runScriptTest(input: TestInput, body: unknown): Promise<ScriptTestDto> {
  const request = readRequest(body);
  const result = await testScript({
    source: input.source,
    secrets: input.secrets,
    ...(request.params ? { params: request.params } : {}),
    ...(request.country ? { country: request.country } : {}),
  });
  const base: ScriptTestDto = { ...result, check: null, gate: null };
  if (!request.check || result.lease === null) return base;
  return { ...base, ...(await checkThroughLease(input, request)) };
}
