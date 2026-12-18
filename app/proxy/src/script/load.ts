// Loads a script into a sandbox and checks its shape (spec 2.7). parseScript and
// createScriptSource share this path, so both refuse the same scripts.

import { ScriptError } from "./errors.ts";
import { validateMeta } from "./meta.ts";
import { loadSandbox, type Sandbox, type SandboxHost } from "./sandbox.ts";
import { DEFAULT_SCRIPT_LIMITS, type ParsedScript, type ScriptLimits } from "./types.ts";

export function resolveLimits(limits: Partial<ScriptLimits> | undefined): ScriptLimits {
  const resolved = { ...DEFAULT_SCRIPT_LIMITS, ...limits };
  for (const [name, value] of Object.entries(resolved)) {
    if (!Number.isFinite(value) || value <= 0) {
      throw new ScriptError(`Script limit ${name} is ${String(value)}. Give a positive number.`);
    }
  }
  return resolved;
}

function describe(sandbox: Sandbox): ParsedScript {
  const hasAcquire = sandbox.has("acquire");
  const hasRenew = sandbox.has("renew");
  const hasRoute = sandbox.has("FindProxyForURL");
  const meta = sandbox.meta === null ? null : validateMeta(sandbox.meta);
  if (!hasAcquire && !hasRoute) {
    throw new ScriptError("The script defines neither FindProxyForURL nor acquire. Define at least one of them.");
  }
  if (hasAcquire && meta === null) {
    throw new ScriptError("The script defines acquire but no meta. Add var meta = { name, upstreamHosts, secrets, params }.");
  }
  if (hasRenew && !hasAcquire) {
    throw new ScriptError("The script defines renew but no acquire. Add acquire(ctx, request) or remove renew.");
  }
  return { meta, hasAcquire, hasRenew, hasRoute, hasAccept: sandbox.has("accept"), plainPac: !hasAcquire };
}

export async function loadScript(
  source: string,
  host: SandboxHost,
  limits: ScriptLimits,
  redact: (text: string) => string,
): Promise<{ sandbox: Sandbox; parsed: ParsedScript }> {
  if (typeof source !== "string" || source.trim().length === 0) {
    throw new ScriptError("The script source is empty. Give a PAC file or a script with acquire.");
  }
  const sandbox = await loadSandbox(source, host, limits, redact);
  try {
    return { sandbox, parsed: describe(sandbox) };
  } catch (error) {
    sandbox.dispose();
    throw error;
  }
}
