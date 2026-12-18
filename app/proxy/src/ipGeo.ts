// IP-to-geo lookup (spec section 2.5, rule 3). It runs through the proxy and
// returns the country and the IANA timezone of the exit IP. The timezone feeds
// the mismatch check against the profile's claimed timezone.

import type { Dispatcher } from "undici";
import type { JsonHttpClient } from "./httpClient.ts";

export interface IpGeo {
  country: string;
  timezone: string;
}

export interface IpGeoLookup {
  lookup(ip: string, dispatcher?: Dispatcher): Promise<IpGeo>;
}

export interface IpGeoLookupOptions {
  baseUrl: string;
  http: JsonHttpClient;
  buildUrl?: (baseUrl: string, ip: string) => string;
}

export function createIpGeoLookup(options: IpGeoLookupOptions): IpGeoLookup {
  const buildUrl = options.buildUrl ?? ((base, ip) => `${base}/${encodeURIComponent(ip)}`);
  return {
    async lookup(ip, dispatcher) {
      const response = await options.http.getJson(buildUrl(options.baseUrl, ip), { dispatcher });
      if (response.status < 200 || response.status >= 300) {
        throw new Error(`ip-to-geo lookup failed with status ${response.status}`);
      }
      return parseGeo(response.body);
    },
  };
}

function parseGeo(body: unknown): IpGeo {
  if (typeof body !== "object" || body === null) {
    throw new Error("ip-to-geo response was not an object");
  }
  const record = body as Record<string, unknown>;
  const country = firstString(record.countryCode, record.country_code, record.country);
  const timezone = firstString(record.timezone, record.time_zone);
  if (country === undefined || timezone === undefined) {
    throw new Error("ip-to-geo response missing country or timezone");
  }
  return { country, timezone };
}

function firstString(...values: unknown[]): string | undefined {
  for (const value of values) {
    if (typeof value === "string" && value.length > 0) return value;
  }
  return undefined;
}
