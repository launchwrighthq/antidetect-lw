// The service-level provider client. It dispatches to the three provider imports
// and reads the API key from the keychain. importProviderEndpoints is the flow a
// launch uses: it never takes the key as a plain argument.

import type { KeychainStore } from "../keychain.ts";
import { createJsonHttpClient, type JsonHttpClient, type JsonPostClient } from "../httpClient.ts";
import { createDataimpulseClient } from "./dataimpulse.ts";
import { createIproyalClient } from "./iproyal.ts";
import { createWebshareClient } from "./webshare.ts";
import type { ProviderBaseUrls, ProviderClient, ProviderEndpoint, ProviderImport, ProxyProvider } from "./types.ts";

export interface ProviderClientOptions {
  http?: JsonHttpClient & JsonPostClient;
  baseUrls?: ProviderBaseUrls;
}

export function createProviderClient(options: ProviderClientOptions = {}): ProviderClient {
  const http = options.http ?? createJsonHttpClient();
  const clients: Record<ProxyProvider, ProviderImport> = {
    iproyal: createIproyalClient(http, options.baseUrls?.iproyal),
    webshare: createWebshareClient(http, options.baseUrls?.webshare),
    dataimpulse: createDataimpulseClient(),
  };
  return {
    listEndpoints(provider, apiKey, country) {
      const client = clients[provider];
      if (!client) throw new Error(`unknown proxy provider: ${provider}`);
      return client.listEndpoints(apiKey, country);
    },
  };
}

export function providerApiKeyName(provider: ProxyProvider): string {
  return `proxy-provider/${provider}/api-key`;
}

export async function importProviderEndpoints(
  provider: ProxyProvider,
  keychain: KeychainStore,
  client: ProviderClient,
  country?: string,
): Promise<ProviderEndpoint[]> {
  const apiKey = await keychain.get(providerApiKeyName(provider));
  if (apiKey === null || apiKey.length === 0) {
    throw new Error(`no API key stored for provider ${provider}`);
  }
  return client.listEndpoints(provider, apiKey, country);
}
