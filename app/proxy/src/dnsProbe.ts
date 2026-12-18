// Prove DNS resolves at the proxy, not the local resolver (spec section 2.5,
// rule 3; R31). The probe fetches a hostname URL through the proxy dispatcher.
// undici sends the hostname to the proxy, so a reply means the proxy resolved the
// name itself. The probe reports whether the proxy answered, nothing it did not
// measure.

import type { Dispatcher } from "undici";
import type { JsonHttpClient } from "./httpClient.ts";

export interface DnsProbe {
  resolve(dispatcher?: Dispatcher): Promise<boolean>;
}

export interface DnsProbeOptions {
  hostUrl: string;
  http: JsonHttpClient;
}

export function createDnsProbe(options: DnsProbeOptions): DnsProbe {
  return {
    async resolve(dispatcher) {
      // Any HTTP response means the proxy resolved the hostname and connected. A
      // DNS or connect failure throws, which the caller reads as not proven.
      await options.http.getJson(options.hostUrl, { dispatcher });
      return true;
    },
  };
}
