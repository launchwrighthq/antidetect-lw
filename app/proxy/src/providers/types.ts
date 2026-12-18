// Provider import types (spec section 2.5, D17). A provider import lists a
// seller's endpoints from its API given an API key. It adds endpoints and never
// assigns one to a profile by itself.

import type { ProxyConfig } from "@antidetect/contracts";

export type ProxyProvider = "iproyal" | "webshare" | "dataimpulse";

export const proxyProviders: readonly ProxyProvider[] = ["iproyal", "webshare", "dataimpulse"];

export interface ProviderEndpoint {
  provider: ProxyProvider;
  type: ProxyConfig["type"];
  host: string;
  port: number;
  username?: string;
}

// One provider's client, bound to that provider's base URL. A country, when
// given, requests endpoints in that exit country (spec section 2.5, option 3, R28).
export interface ProviderImport {
  listEndpoints(apiKey: string, country?: string): Promise<ProviderEndpoint[]>;
}

// The service-level client that dispatches to the three providers.
export interface ProviderClient {
  listEndpoints(provider: ProxyProvider, apiKey: string, country?: string): Promise<ProviderEndpoint[]>;
}

export interface ProviderBaseUrls {
  iproyal?: string;
  webshare?: string;
}
