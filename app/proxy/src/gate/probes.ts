// The four default probes of the exit gate (spec 2026-11-20-proxy-exit-gate 2.4).
// Each probe sends its requests through the candidate lease and returns pass,
// fail or unknown with a reason. The gate applies the deadline and onUnknown.

import { isIPv6 } from "node:net";
import { request, type Dispatcher } from "undici";
import type { GateInput, GateProbeName, IntelRejectFlag, ProbeResult } from "./types.ts";

export const IPV4_ECHO_URL = "https://api64.ipify.org";
export const GOOGLE_SEARCH_URL = "https://www.google.com/search";
export const MICROSOFT_LOGIN_URL = "https://login.live.com/";
export const GOOGLE_MAX_BODY_BYTES = 64 * 1024;

export interface ProbeResponse {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

export interface ProbeRequestOptions {
  dispatcher: Dispatcher;
  headers: Record<string, string>;
  signal: AbortSignal;
  maxBodyBytes: number;
}

// One GET with no redirect follow. It reads at most maxBodyBytes of the body.
export type ProbeRequest = (url: string, options: ProbeRequestOptions) => Promise<ProbeResponse>;

export interface ProbeVerdict {
  result: ProbeResult;
  reason: string;
}

export interface ProbeContext {
  input: GateInput;
  intelReject: readonly IntelRejectFlag[];
  word: string;
  // A GET through the lease, under the probe's deadline.
  get(url: string, headers: Record<string, string>, maxBodyBytes: number): Promise<ProbeResponse>;
}

export type Probe = (context: ProbeContext) => Promise<ProbeVerdict>;

export const requestThroughLease: ProbeRequest = async (url, options) => {
  const response = await request(url, {
    method: "GET",
    dispatcher: options.dispatcher,
    headers: options.headers,
    signal: options.signal,
  });
  const body = await readCapped(response.body, options.maxBodyBytes);
  return { status: response.statusCode, headers: response.headers, body };
};

type ResponseBody = AsyncIterable<Buffer> & { dump(opts: { limit: number }): Promise<void> };

async function readCapped(body: ResponseBody, maxBytes: number): Promise<string> {
  // dump discards the body and closes it past limit bytes. undici reads a limit of 0 as its 128 KB default.
  if (maxBytes === 0) {
    await body.dump({ limit: 1 });
    return "";
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of body) {
    chunks.push(chunk);
    size += chunk.length;
    if (size >= maxBytes) break;
  }
  return Buffer.concat(chunks).subarray(0, maxBytes).toString("utf8");
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// undici's ProxyAgent throws "Proxy response (504) !== 200 when HTTP Tunneling"
// when the proxy answers CONNECT with another status.
const REFUSED_TUNNEL = /Proxy response \((\d+)\) !== 200/;

// The CONNECT status of a refused tunnel, or null for any other error.
export function refusedTunnelStatus(error: unknown): number | null {
  for (let current: unknown = error; current instanceof Error; current = current.cause) {
    const match = REFUSED_TUNNEL.exec(current.message);
    if (match) return Number(match[1]);
  }
  return null;
}

// A refused tunnel fails a site probe; any other request error is unknown.
function requestFailure(error: unknown): ProbeVerdict {
  const status = refusedTunnelStatus(error);
  if (status !== null) return { result: "fail", reason: `the proxy refused the tunnel with ${status}` };
  return { result: "unknown", reason: errorMessage(error) };
}

const ipv4: Probe = async ({ input, get }) => {
  if (input.exitIp !== null && isIPv6(input.exitIp)) {
    return { result: "fail", reason: `the exit IP ${input.exitIp} is IPv6` };
  }
  let response: ProbeResponse;
  try {
    response = await get(IPV4_ECHO_URL, {}, 64);
  } catch (error) {
    return { result: "unknown", reason: `api64.ipify.org: ${errorMessage(error)}` };
  }
  const answer = response.body.trim();
  if (response.status !== 200) return { result: "unknown", reason: `api64.ipify.org answered ${response.status}` };
  if (isIPv6(answer)) return { result: "fail", reason: `api64.ipify.org answered the IPv6 address ${answer}` };
  return { result: "pass", reason: `IPv4 ${answer}` };
};

function raisedFlags(intel: NonNullable<GateInput["intel"]>, reject: readonly IntelRejectFlag[]): IntelRejectFlag[] {
  return reject.filter((flag) => (flag === "datacenter" ? intel.connection === "datacenter" : intel[flag] === true));
}

const intel: Probe = async ({ input, intelReject }) => {
  const record = input.intel;
  if (record === null || !record.sources.some((source) => source.ok)) {
    return { result: "unknown", reason: "no intel source answered" };
  }
  const raised = raisedFlags(record, intelReject);
  if (raised.length > 0) return { result: "fail", reason: raised.join(", ") };
  return { result: "pass", reason: `no rejected flag, connection ${record.connection}` };
};

function headerValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

const google: Probe = async ({ input, word, get }) => {
  const url = `${GOOGLE_SEARCH_URL}?q=${encodeURIComponent(word)}&hl=en`;
  const headers = { "User-Agent": input.userAgent, "Accept-Language": input.acceptLanguage };
  let response: ProbeResponse;
  try {
    response = await get(url, headers, GOOGLE_MAX_BODY_BYTES);
  } catch (error) {
    return requestFailure(error);
  }
  const { status } = response;
  if (status === 429) return { result: "fail", reason: "429" };
  const location = headerValue(response.headers.location);
  if (status >= 300 && status < 400 && location !== undefined) {
    const path = new URL(location, url).pathname;
    if (path.includes("/sorry/")) return { result: "fail", reason: `${status} to ${path}` };
  }
  if (response.body.toLowerCase().includes("unusual traffic")) {
    return { result: "fail", reason: `${status} with "unusual traffic" in the page` };
  }
  return { result: "pass", reason: String(status) };
};

const microsoft: Probe = async ({ get }) => {
  let response: ProbeResponse;
  try {
    response = await get(MICROSOFT_LOGIN_URL, {}, 0);
  } catch (error) {
    return requestFailure(error);
  }
  if (response.status >= 500) return { result: "fail", reason: String(response.status) };
  return { result: "pass", reason: String(response.status) };
};

export const PROBES: Readonly<Record<GateProbeName, Probe>> = { ipv4, intel, google, microsoft };
