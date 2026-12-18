// ipwho.is: location and the connection ISP, org and ASN. Terms
// (ipwhois.io/documentation, read 2026-11-20): no key, commercial use allowed,
// 1,000 requests a day per client IP, HTTP 429 past it. The security flags are
// on the paid endpoint only.

import type { JsonHttpClient } from "../httpClient.ts";
import { objectBody, point, text, type JsonRecord } from "./fields.ts";
import type { IntelSource, SourceAnswer } from "./types.ts";

const NAME = "ipwho.is";

export function parseIpwhoIs(body: JsonRecord): SourceAnswer {
  if (body.success !== true) throw new Error(`${NAME} refused the lookup: ${text(body, "message") ?? "no reason"}`);
  const connection = (typeof body.connection === "object" && body.connection !== null ? body.connection : {}) as JsonRecord;
  const asn = connection.asn;
  return {
    country: text(body, "country_code"),
    region: text(body, "region"),
    city: text(body, "city"),
    isp: text(connection, "isp"),
    org: text(connection, "org"),
    asn: typeof asn === "number" && Number.isInteger(asn) ? `AS${asn}` : undefined,
    geo: point(body.latitude, body.longitude),
  };
}

export const ipwhoIsSource: IntelSource = {
  name: NAME,
  async fetch(ip: string, http: JsonHttpClient, signal: AbortSignal): Promise<SourceAnswer> {
    return parseIpwhoIs(objectBody(NAME, await http.getJson(`https://ipwho.is/${encodeURIComponent(ip)}`, { signal })));
  },
};
