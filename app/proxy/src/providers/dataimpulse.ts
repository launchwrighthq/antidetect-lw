// DataImpulse import. The DataImpulse docs (docs.dataimpulse.com) and its reseller
// API (api.dataimpulse.com/reseller, a Postman collection) have no call that lists
// proxies: every proxy is the one gateway with the proxy login of the dashboard.
// The import therefore fails with the manual setup and sends no request.

import type { ProviderEndpoint, ProviderImport } from "./types.ts";

export function createDataimpulseClient(): ProviderImport {
  return {
    listEndpoints(): Promise<ProviderEndpoint[]> {
      return Promise.reject(
        new Error(
          "dataimpulse has no API that lists proxies: every DataImpulse proxy is the gateway gw.dataimpulse.com, port 823 for HTTP or 824 for SOCKS5, with the proxy login of your dashboard. Add it as a manual proxy",
        ),
      );
    },
  };
}
