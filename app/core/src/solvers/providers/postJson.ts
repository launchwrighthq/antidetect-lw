// The POST JSON client of the provider APIs (spec 2.7). It uses Node's global fetch
// (undici), which reads no proxy env, so a request goes from core directly to the
// provider and never through the profile's proxy.

import { ProviderError } from "./providerErrors.ts";

export const PROVIDER_REQUEST_TIMEOUT_MS = 15_000;

export interface ProviderHttpResponse {
  status: number;
  /** The parsed JSON body; null for an empty body, or for a 5xx body that is not JSON. */
  body: unknown;
}

/** Throws ProviderError request_timeout, network_error or bad_response; rethrows the abort reason of signal. */
export type PostJson = (url: string, body: unknown, signal: AbortSignal) => Promise<ProviderHttpResponse>;

function parseJson(text: string, status: number, path: string): unknown {
  if (text.length === 0) return null;
  try {
    return JSON.parse(text);
  } catch {
    // A 5xx body is often an HTML page of a load balancer; the caller maps the status alone.
    if (status >= 500) return null;
    throw new ProviderError("bad_response", `${path}: HTTP ${status} body is not JSON`);
  }
}

export function createPostJson(timeoutMs = PROVIDER_REQUEST_TIMEOUT_MS, fetchFn: typeof fetch = fetch): PostJson {
  return async (url, body, signal) => {
    const timeout = AbortSignal.timeout(timeoutMs);
    const path = new URL(url).pathname;
    try {
      const response = await fetchFn(url, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.any([signal, timeout]),
      });
      const text = await response.text();
      return { status: response.status, body: parseJson(text, response.status, path) };
    } catch (error) {
      if (error instanceof ProviderError) throw error;
      if (signal.aborted) throw signal.reason;
      if (timeout.aborted) throw new ProviderError("request_timeout", `${path}: no answer within ${timeoutMs} ms`);
      throw new ProviderError("network_error", `${path}: ${error instanceof Error ? error.message : String(error)}`);
    }
  };
}
