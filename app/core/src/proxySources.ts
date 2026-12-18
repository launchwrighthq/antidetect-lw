// Build the lease source of a provider or script proxy row (spec
// 2026-11-19-programmable-proxy D1, D5 to D7) and the lease request it serves.

import {
  createIproyalSource,
  createScriptSource,
  createWebshareSource,
  type GateConfig,
  type JsonHttpClient,
  type LeaseRequest,
  type ProviderAccount,
  type ProxySource,
  type SecretReader,
} from "@antidetect/proxy";
import { unprocessable } from "./errors.ts";
import type { AcceptHook } from "./proxyGate.ts";
import type { LeaseProvider, SourceConfig } from "./proxySourceConfig.ts";
import type { ProxyScriptStore } from "./scriptStore.ts";

export interface ProxySourceDeps {
  secrets: SecretReader;
  http: JsonHttpClient;
  scripts: ProxyScriptStore;
  // The last distinct exits of a profile, newest first (spec 2.6, Webshare).
  recentExits: (profileId: string) => Promise<string[]>;
  // The provider account a source names (proxy screen accounts D3). A missing slug throws.
  account: (provider: LeaseProvider, slug: string | undefined) => ProviderAccount;
}

export interface BuiltSource {
  source: ProxySource;
  request: LeaseRequest;
  // Frees the QuickJS runtime of a script source. A no-op for a provider.
  dispose(): void;
  // The script's meta.gate and accept hook. A provider has neither.
  scriptGate: GateConfig | null;
  accept: AcceptHook | null;
}

const NO_SCRIPT_GATE = { scriptGate: null, accept: null };

function leaseRequest(profileId: string, config: SourceConfig, params: Record<string, unknown>): LeaseRequest {
  const request: LeaseRequest = { profileId, params };
  if (config.country !== undefined) request.country = config.country;
  return request;
}

export async function buildProxySource(
  kind: "provider" | "script",
  config: SourceConfig,
  profileId: string,
  deps: ProxySourceDeps,
): Promise<BuiltSource> {
  if (kind === "script") {
    const scriptId = config.scriptId;
    if (scriptId === undefined || !deps.scripts.exists(scriptId)) {
      throw unprocessable(`the proxy of profile ${profileId} names script ${String(scriptId)}, which does not exist; pick a saved script`);
    }
    const script = deps.scripts.get(scriptId);
    const source = await createScriptSource({ id: scriptId, source: script.source, secrets: deps.secrets });
    return {
      source,
      request: leaseRequest(profileId, config, { ...config.params }),
      dispose: () => source.dispose(),
      scriptGate: source.meta?.gate ?? null,
      accept: (report, intel) => source.accept(report, intel),
    };
  }
  if (config.provider === "iproyal") {
    const params = config.lifetimeMinutes === undefined ? {} : { lifetimeMinutes: config.lifetimeMinutes };
    const source = createIproyalSource({ secrets: deps.secrets, account: deps.account("iproyal", config.account) });
    return { source, request: leaseRequest(profileId, config, params), dispose: () => {}, ...NO_SCRIPT_GATE };
  }
  if (config.provider === "webshare") {
    const account = deps.account("webshare", config.account);
    const source = createWebshareSource({ secrets: deps.secrets, http: deps.http, recentHosts: deps.recentExits, account });
    return { source, request: leaseRequest(profileId, config, {}), dispose: () => {}, ...NO_SCRIPT_GATE };
  }
  throw unprocessable(`the proxy of profile ${profileId} names provider ${String(config.provider)}; use iproyal or webshare`);
}
