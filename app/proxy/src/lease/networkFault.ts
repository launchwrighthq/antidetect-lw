// The fault kind of a failure: the host's own network, a deadline, or a fault of the proxy.
// ENOTFOUND stays a proxy fault: a removed hostname is a real change.

import type { LeaseFault } from "./types.ts";

const NETWORK_CODES: ReadonlySet<string> = new Set(["EAI_AGAIN", "ENETUNREACH", "ENETDOWN", "EHOSTUNREACH"]);
// undici wraps a socket error in cause, and AggregateError holds one per address.
const MAX_DEPTH = 4;

// A deadline that passed: the socket timeout, the undici timeouts and AbortSignal.timeout.
const TIMEOUT_CODES: ReadonlySet<string> = new Set([
  "ETIMEDOUT",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_HEADERS_TIMEOUT",
  "UND_ERR_BODY_TIMEOUT",
]);

export function isNetworkCode(code: unknown): boolean {
  return typeof code === "string" && NETWORK_CODES.has(code);
}

interface FailureRecord {
  code?: unknown;
  status?: unknown;
  name?: unknown;
  cause?: unknown;
  errors?: unknown;
}

// True when error, its cause chain or an error of an AggregateError matches.
function anyInChain(error: unknown, match: (record: FailureRecord) => boolean, depth = 0): boolean {
  if (depth > MAX_DEPTH || typeof error !== "object" || error === null) return false;
  const record = error as FailureRecord;
  if (match(record)) return true;
  if (anyInChain(record.cause, match, depth + 1)) return true;
  return Array.isArray(record.errors) && record.errors.some((inner) => anyInChain(inner, match, depth + 1));
}

export function isNetworkError(error: unknown): boolean {
  return anyInChain(error, (record) => isNetworkCode(record.code));
}

// The first record of the chain that says why: an HTTP status, a string code or a deadline.
function telling(error: unknown): FailureRecord | null {
  let found: FailureRecord | null = null;
  anyInChain(error, (record) => {
    const tells = typeof record.status === "number" || typeof record.code === "string" || record.name === "TimeoutError";
    if (tells) found = record;
    return tells;
  });
  return found;
}

// The lease fault of a failed connect or check, or null when the error names no proxy fault:
// a site status, a SOCKS reply about the site, or an error with no code and no status.
export function failureFaultOf(error: unknown): LeaseFault | null {
  if (isNetworkError(error)) return "network";
  const record = telling(error);
  if (record === null) return null;
  const code = typeof record.code === "string" ? record.code : undefined;
  if (record.status === 407 || code === "SOCKS_AUTH_REJECTED") return "auth_rejected";
  if (record.status === 503 || code === "SOCKS_REPLY_1" || code === "SOCKS_REPLY_2") return "unavailable";
  if (record.status !== undefined || code?.startsWith("SOCKS_REPLY_")) return null;
  if ((code !== undefined && TIMEOUT_CODES.has(code)) || record.name === "TimeoutError") return "timeout";
  return code === undefined ? null : "connect_failed";
}
