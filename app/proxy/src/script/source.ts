// createScriptSource: a ProxySource backed by one script (spec 2.2, 2.7, 2.8). One QuickJS
// runtime serves every call. Secrets are read before each acquire or renew, because a
// call inside QuickJS is synchronous and cannot wait for the keychain.

import type { IpIntel } from "@antidetect/contracts";
import type { GateReport } from "../gate/types.ts";
import type { Lease, LeaseFault, LeaseRequest } from "../lease/types.ts";
import { ScriptError } from "./errors.ts";
import { guardLease, validateLease } from "./lease.ts";
import { loadScript, resolveLimits } from "./load.ts";
import { defaultRandomBytes, randomString } from "./random.ts";
import { createRedactor } from "./redact.ts";
import type { SandboxHost } from "./sandbox.ts";
import type { ScriptMeta, ScriptSource, ScriptSourceOptions } from "./types.ts";

const MAX_LOG_LINES = 200;
const UPSTREAM_ROUTE = "PROXY UPSTREAM";

export async function createScriptSource(options: ScriptSourceOptions): Promise<ScriptSource> {
  const limits = resolveLimits(options.limits);
  const now = options.now ?? Date.now;
  const randomBytes = options.randomBytes ?? defaultRandomBytes;
  const redactor = createRedactor();
  const lines: string[] = [];
  let declared: readonly string[] = [];
  let secretValues = new Map<string, string>();

  const host: SandboxHost = {
    secret(name) {
      if (!declared.includes(name)) {
        throw new ScriptError(`Secret "${name}" is not declared. Add it to meta.secrets.`);
      }
      const value = secretValues.get(name);
      if (value === undefined) {
        throw new ScriptError(`Secret "${name}" is not set. Write it with PUT /api/proxy-secrets/${name}.`);
      }
      return value;
    },
    randomString: (length, alphabet) => randomString(length, alphabet, randomBytes),
    now,
    log(message) {
      if (lines.length < MAX_LOG_LINES) lines.push(redactor.redact(message));
      else if (lines.length === MAX_LOG_LINES) lines.push(`Log stopped after ${MAX_LOG_LINES} lines.`);
    },
  };

  const { sandbox, parsed } = await loadScript(options.source, host, limits, redactor.redact);
  const meta: ScriptMeta | null = parsed.meta;
  declared = meta?.secrets ?? [];
  const upstreamHosts = meta?.upstreamHosts ?? [];
  let disposed = false;

  const ensureLive = (): void => {
    if (disposed) throw new ScriptError(`Script source "${options.id}" is disposed. Create a new one.`);
  };

  const readSecrets = async (): Promise<Map<string, string>> => {
    const values = new Map<string, string>();
    for (const name of declared) {
      const value = await options.secrets.get(name);
      if (value !== null) values.set(name, value);
    }
    redactor.add(values.values());
    return values;
  };

  const runLifecycle = async (hook: "acquire" | "renew", args: unknown[], request: LeaseRequest): Promise<Lease | null> => {
    const values = await readSecrets();
    ensureLive();
    const params = { ...meta?.params, ...options.params, ...request.params };
    secretValues = values;
    let raw: unknown;
    try {
      raw = sandbox.call(hook, args, params, limits.lifecycleMs);
    } finally {
      secretValues = new Map();
    }
    if (raw === null && hook === "renew") return null;
    const lease = validateLease(raw, hook, now(), redactor.redact);
    guardLease(lease, upstreamHosts, redactor.values(), redactor.redact);
    return lease;
  };

  const acquire = async (request: LeaseRequest): Promise<Lease> => {
    ensureLive();
    if (!parsed.hasAcquire) {
      throw new ScriptError(`Script "${options.id}" is plain PAC and has no acquire. Add acquire(ctx, request) to make it a lease source.`);
    }
    return (await runLifecycle("acquire", [request], request)) as Lease;
  };

  return {
    kind: "script",
    name: options.id,
    upstreamHosts,
    meta,
    plainPac: parsed.plainPac,
    acquire,
    async renew(lease: Lease, fault: LeaseFault, request: LeaseRequest): Promise<Lease | null> {
      ensureLive();
      if (!parsed.hasRenew) return acquire(request);
      const visible: Partial<Lease> = { ...lease };
      delete visible.password;
      return runLifecycle("renew", [visible, fault], request);
    },
    async route(url: string, hostName: string): Promise<string> {
      ensureLive();
      if (!parsed.hasRoute) return UPSTREAM_ROUTE;
      const result = sandbox.call("FindProxyForURL", [url, hostName], null, limits.routeMs);
      if (typeof result !== "string") {
        throw new ScriptError(redactor.redact(`FindProxyForURL returned ${JSON.stringify(result)}, not a string. Return a PAC result such as "PROXY UPSTREAM".`));
      }
      return result;
    },
    async accept(report: GateReport, intel: IpIntel | null): Promise<true | string> {
      ensureLive();
      if (!parsed.hasAccept) return true;
      let verdict: unknown;
      try {
        verdict = sandbox.call("accept", [{ ...report, intel }], { ...meta?.params, ...options.params }, limits.lifecycleMs);
      } catch (error) {
        if (error instanceof ScriptError) return error.message;
        throw error;
      }
      if (verdict === true) return true;
      if (typeof verdict === "string" && verdict.length > 0) return redactor.redact(verdict);
      return redactor.redact(`accept returned ${JSON.stringify(verdict)}. Return true to accept or a reason string to reject.`);
    },
    logs: () => [...lines],
    dispose() {
      if (disposed) return;
      disposed = true;
      sandbox.dispose();
    },
  };
}
