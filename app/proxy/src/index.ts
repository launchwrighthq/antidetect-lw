// @antidetect/proxy: the proxy layer (spec section 2.5, D6, D17). It models the
// five proxy types, checks a proxy against the profile timezone, builds the
// engine launch args that force DNS and WebRTC through the proxy, and imports
// endpoints from the IPRoyal, Webshare and DataImpulse APIs. Provider API keys
// come from the keychain, never from a stored string.

export type { ProxyConfig, ProxyType } from "@antidetect/contracts";

export {
  proxyTransport,
  requiresTunnel,
  resolveProxyEndpoint,
  type LocalEndpoint,
  type ProxyTransport,
  type ResolvedProxyEndpoint,
} from "./proxyModel.ts";

export {
  endpointLaunchArgs,
  proxyLaunchArgs,
  webrtcExitOnlyEnforced,
  WEBRTC_FLAG,
  type LaunchArgsInput,
} from "./launchArgs.ts";

export { proxyDispatcher } from "./proxyDispatcher.ts";

export { createDnsProbe, type DnsProbe, type DnsProbeOptions } from "./dnsProbe.ts";

export {
  createJsonHttpClient,
  type HttpRequestOptions,
  type HttpResponse,
  type JsonHttpClient,
  type JsonPostClient,
} from "./httpClient.ts";

export { createExitIpReader, type ExitIpReader, type ExitIpReaderOptions } from "./exitIp.ts";

export { createIpGeoLookup, type IpGeo, type IpGeoLookup, type IpGeoLookupOptions } from "./ipGeo.ts";

export {
  createHttpProxyChecker,
  createProxyChecker,
  type HttpProxyCheckerOptions,
  type ProxyCheckDeps,
  type ProxyCheckResult,
  type ProxyChecker,
} from "./check.ts";

export { createRelayedProxyChecker } from "./relayedChecker.ts";

export { leaseFaultOf, relayRequired, startProxyRelay, type ProxyRelay, type ProxyRelayOptions } from "./relay.ts";
export { startRuleRelay, type RuleRelay, type RuleRelayOptions } from "./ruleRelay.ts";
export { openUpstreamTunnel, UpstreamProxyError, type TunnelTarget } from "./upstreamTunnel.ts";

export {
  DEFAULT_LEASE_POLICY,
  leaseToProxyConfig,
  type Lease,
  type LeaseCheckResult,
  type LeaseClock,
  type LeaseEvent,
  type LeaseFault,
  type LeaseManager,
  type LeaseManagerDeps,
  type LeasePolicy,
  type LeaseRecoveryPolicy,
  type LeaseRecoveryState,
  type LeaseRequest,
  type ProxySource,
  type SecretReader,
} from "./lease/types.ts";
export { createLeaseManager } from "./lease/leaseManager.ts";
export { failureFaultOf, isNetworkCode, isNetworkError } from "./lease/networkFault.ts";
export { untilAborted } from "./untilAborted.ts";
export { parsePacResult, type PacTarget } from "./lease/pac.ts";
export { createIproyalSource, type IproyalSourceOptions } from "./lease/iproyalSource.ts";
export {
  createWebshareSource,
  listWebshareAddresses,
  listWebshareCountries,
  type AddressKey,
  type WebshareSourceOptions,
} from "./lease/webshareSource.ts";
export { listIproyalCountries } from "./lease/iproyalCountries.ts";
export {
  ACCOUNT_SLUG_PATTERN,
  accountSecretName,
  accountSecretNames,
  DEFAULT_ACCOUNT_SLUG,
  DEFAULT_PROVIDER_ACCOUNT,
  PROVIDER_ACCOUNT_FIELDS,
  readAccountSecret,
  type AccountProvider,
  type ProviderAccount,
} from "./lease/providerAccount.ts";
export {
  BUILTIN_SCRIPTS,
  createScriptSource,
  parseScript,
  ScriptError,
  ScriptGuardError,
  ScriptMemoryError,
  ScriptTimeoutError,
  testScript,
  type BuiltinScript,
  type ParsedScript,
  type ScriptMeta,
  type ScriptSource,
  type ScriptTestResult,
} from "./script/index.ts";

export * from "./gate/index.ts";

export { createInMemoryKeychain, type KeychainStore } from "./keychain.ts";
export { openFileKeychain } from "./fileKeychain.ts";

export {
  createDataimpulseClient,
  createIproyalClient,
  createProviderClient,
  createWebshareClient,
  importProviderEndpoints,
  providerApiKeyName,
  proxyProviders,
  type ProviderBaseUrls,
  type ProviderClient,
  type ProviderClientOptions,
  type ProviderEndpoint,
  type ProviderImport,
  type ProxyProvider,
} from "./providers/index.ts";

export {
  createIpIntelLookup,
  DEFAULT_INTEL_SOURCES,
  DEFAULT_INTEL_TIMEOUT_MS,
  type IpIntelLookup,
  type IpIntelLookupOptions,
} from "./intel/lookup.ts";
export { mergeIntel } from "./intel/merge.ts";
export type { IntelSource, SourceAnswer, SourceResult } from "./intel/types.ts";
