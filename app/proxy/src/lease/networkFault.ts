// A failure of the host's own network, as opposed to a fault of the proxy address.
// ENOTFOUND stays a proxy fault: a removed hostname is a real change.

const NETWORK_CODES: ReadonlySet<string> = new Set(["EAI_AGAIN", "ENETUNREACH", "ENETDOWN", "EHOSTUNREACH"]);
// undici wraps a socket error in cause, and AggregateError holds one per address.
const MAX_DEPTH = 4;

export function isNetworkCode(code: unknown): boolean {
  return typeof code === "string" && NETWORK_CODES.has(code);
}

// True when error, its cause chain or an error of an AggregateError carries a network code.
export function isNetworkError(error: unknown, depth = 0): boolean {
  if (depth > MAX_DEPTH || typeof error !== "object" || error === null) return false;
  const record = error as { code?: unknown; cause?: unknown; errors?: unknown };
  if (isNetworkCode(record.code)) return true;
  if (isNetworkError(record.cause, depth + 1)) return true;
  return Array.isArray(record.errors) && record.errors.some((inner) => isNetworkError(inner, depth + 1));
}
