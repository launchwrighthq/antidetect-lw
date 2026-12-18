// ipinfo.io: location and the AS owner. With no token it answers the free
// tier, 50,000 requests a month (config.ts DEFAULT_GEO_URL uses it too). The
// "org" field holds the AS number and the owner name, such as
// "AS15169 Google LLC". A bogon address answers { bogon: true }.

import type { JsonHttpClient } from "../httpClient.ts";
import { asnPrefix, objectBody, text, type JsonRecord } from "./fields.ts";
import type { IntelSource, SourceAnswer } from "./types.ts";

const NAME = "ipinfo.io";

export function parseIpinfoIo(body: JsonRecord): SourceAnswer {
  if (body.bogon === true) throw new Error(`${NAME} reports a bogon address`);
  const asOrg = text(body, "org");
  const asn = asnPrefix(asOrg);
  return {
    country: text(body, "country"),
    region: text(body, "region"),
    city: text(body, "city"),
    org: asn && asOrg ? asOrg.slice(asn.length).trim() || undefined : asOrg,
    asn,
    geo: parseLoc(text(body, "loc")),
  };
}

// "38.0088,-122.1175" to a point.
function parseLoc(loc: string | undefined): SourceAnswer["geo"] {
  const parts = loc?.split(",").map(Number);
  if (!parts || parts.length !== 2 || !parts.every(Number.isFinite)) return undefined;
  return { lat: parts[0]!, lon: parts[1]! };
}

export const ipinfoIoSource: IntelSource = {
  name: NAME,
  async fetch(ip: string, http: JsonHttpClient, signal: AbortSignal): Promise<SourceAnswer> {
    const url = `https://ipinfo.io/${encodeURIComponent(ip)}/json`;
    return parseIpinfoIo(objectBody(NAME, await http.getJson(url, { signal })));
  },
};
