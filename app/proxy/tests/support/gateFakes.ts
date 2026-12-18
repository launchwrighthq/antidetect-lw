// Fakes for the exit gate tests: merged intel, gate input and a scripted probe
// request. No request leaves the process.

import type { IpIntel } from "@antidetect/contracts";
import type { GateInput } from "../../src/gate/types.ts";
import type { ProbeRequest, ProbeRequestOptions, ProbeResponse } from "../../src/gate/probes.ts";

export function fakeIntel(extra: Partial<IpIntel> = {}): IpIntel {
  return {
    ip: "203.0.113.7",
    country: "US",
    region: null,
    city: null,
    isp: null,
    org: null,
    asn: null,
    connection: "residential",
    vpn: false,
    proxy: false,
    tor: false,
    hosting: false,
    sources: [{ name: "ip-api.com", ok: true }],
    checkedAt: "2026-11-20T00:00:00.000Z",
    ...extra,
  };
}

export function fakeGateInput(extra: Partial<GateInput> = {}): GateInput {
  return {
    exitIp: "203.0.113.7",
    intel: fakeIntel(),
    userAgent: "Mozilla/5.0 (Test)",
    acceptLanguage: "en-US,en;q=0.9",
    ...extra,
  };
}

// An answer for one URL prefix: a response, an error to throw, or "hang" for no answer.
export type FakeAnswer = Partial<ProbeResponse> | Error | "hang";

export interface FakeRequest {
  request: ProbeRequest;
  calls: Array<{ url: string; options: ProbeRequestOptions }>;
}

export const GOOD_ANSWERS: Record<string, FakeAnswer> = {
  "https://api64.ipify.org": { body: "203.0.113.7" },
  "https://www.google.com/": { body: "<html>results</html>" },
  "https://login.live.com/": {},
};

// A URL with no answer of its own gets the GOOD_ANSWERS entry for its prefix.
export function fakeRequest(answers: Record<string, FakeAnswer> = {}): FakeRequest {
  const calls: FakeRequest["calls"] = [];
  const table = { ...GOOD_ANSWERS, ...answers };
  const request: ProbeRequest = async (url, options) => {
    calls.push({ url, options });
    const prefix = Object.keys(table).find((key) => url.startsWith(key));
    if (prefix === undefined) throw new Error(`the fake request has no answer for ${url}`);
    const answer = table[prefix]!;
    if (answer === "hang") return new Promise<ProbeResponse>(() => undefined);
    if (answer instanceof Error) throw answer;
    return { status: 200, headers: {}, body: "", ...answer };
  };
  return { request, calls };
}

// The error undici's ProxyAgent throws when the proxy answers CONNECT with status.
export function refusedTunnel(status: number): Error {
  return new Error(`Proxy response (${status}) !== 200 when HTTP Tunneling`);
}
