// ip-api.com: the only keyless source with the proxy, hosting and mobile flags.
// Terms (ip-api.com/docs/legal, read 2026-11-20): no key, non-commercial use
// only, 45 requests a minute per client IP, plain HTTP only (HTTPS needs pro).
// "proxy" covers a proxy, VPN or Tor exit, so it maps to proxy alone.

import type { JsonHttpClient } from "../httpClient.ts";
import { asnPrefix, flag, objectBody, point, text, type JsonRecord } from "./fields.ts";
import type { IntelSource, SourceAnswer } from "./types.ts";

const NAME = "ip-api.com";
const FIELDS = "status,message,countryCode,regionName,city,lat,lon,isp,org,as,mobile,proxy,hosting";

export function parseIpApiCom(body: JsonRecord): SourceAnswer {
  if (body.status !== "success") throw new Error(`${NAME} refused the lookup: ${text(body, "message") ?? "no reason"}`);
  return {
    country: text(body, "countryCode"),
    region: text(body, "regionName"),
    city: text(body, "city"),
    isp: text(body, "isp"),
    org: text(body, "org"),
    asn: asnPrefix(text(body, "as")),
    geo: point(body.lat, body.lon),
    hosting: flag(body, "hosting"),
    mobile: flag(body, "mobile"),
    proxy: flag(body, "proxy"),
  };
}

export const ipApiComSource: IntelSource = {
  name: NAME,
  async fetch(ip: string, http: JsonHttpClient, signal: AbortSignal): Promise<SourceAnswer> {
    const url = `http://ip-api.com/json/${encodeURIComponent(ip)}?fields=${FIELDS}`;
    return parseIpApiCom(objectBody(NAME, await http.getJson(url, { signal })));
  },
};
