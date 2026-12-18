// A small JSON HTTP client over undici. The proxy check and the provider imports
// use it. A dispatcher routes the request through a proxy; the provider imports
// pass none and reach the provider API directly.

import { request, type Dispatcher } from "undici";

export interface HttpRequestOptions {
  headers?: Record<string, string>;
  dispatcher?: Dispatcher;
  // Aborts the request, such as AbortSignal.timeout for a per-call deadline.
  signal?: AbortSignal;
}

export interface HttpResponse {
  status: number;
  body: unknown;
}

export interface JsonHttpClient {
  getJson(url: string, options?: HttpRequestOptions): Promise<HttpResponse>;
}

// A POST with a JSON body, for a provider API that takes its query in the body.
export interface JsonPostClient {
  postJson(url: string, body: unknown, options?: HttpRequestOptions): Promise<HttpResponse>;
}

export function createJsonHttpClient(): JsonHttpClient & JsonPostClient {
  return {
    async postJson(url, body, options) {
      const response = await request(url, {
        method: "POST",
        headers: { ...options?.headers, "content-type": "application/json" },
        body: JSON.stringify(body),
        dispatcher: options?.dispatcher,
        signal: options?.signal,
      });
      return { status: response.statusCode, body: await readJson(response.body) };
    },
    async getJson(url, options) {
      const response = await request(url, {
        method: "GET",
        headers: options?.headers,
        dispatcher: options?.dispatcher,
        signal: options?.signal,
      });
      const body = await readJson(response.body);
      return { status: response.statusCode, body };
    },
  };
}

async function readJson(body: { text(): Promise<string> }): Promise<unknown> {
  const text = await body.text();
  if (text.length === 0) return null;
  try {
    return JSON.parse(text);
  } catch {
    throw new Error("proxy layer: response body was not valid JSON");
  }
}
