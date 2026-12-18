// Webshare proxy import. The v2 API lists proxies at /api/v2/proxy/list/ with the
// header Authorization: Token <key>. Each row carries proxy_address, port and
// username. Webshare serves HTTP proxies.

import type { JsonHttpClient } from "../httpClient.ts";
import { fetchProviderList, withQueryParam } from "./list.ts";
import type { ProviderEndpoint, ProviderImport } from "./types.ts";

const DEFAULT_BASE_URL = "https://proxy.webshare.io";

export function createWebshareClient(http: JsonHttpClient, baseUrl: string = DEFAULT_BASE_URL): ProviderImport {
  return {
    listEndpoints(apiKey: string, country?: string): Promise<ProviderEndpoint[]> {
      return fetchProviderList(http, {
        provider: "webshare",
        url: withQueryParam(
          `${baseUrl}/api/v2/proxy/list/?mode=direct&page=1&page_size=100`,
          "country_code__in",
          country,
        ),
        authHeader: { name: "Authorization", value: `Token ${apiKey}` },
        arrayKey: "results",
        hostField: "proxy_address",
        portField: "port",
        userField: "username",
        type: "HTTP",
      });
    },
  };
}
