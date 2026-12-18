// Building blocks for the requests that page fixtures declare.

import type { CaptureSource, Cookie, HeaderList } from "@antidetect/contracts";
import type { RequestSpec, ResponseSpec } from "./traffic.ts";

export function resolveUrl(base: string, path: string): string {
  return new URL(path, base).toString();
}

export function jsonResponse(status: number, value: unknown, setCookies?: Cookie[]): ResponseSpec {
  const response: ResponseSpec = { status, mimeType: "application/json", body: Buffer.from(JSON.stringify(value)) };
  if (setCookies !== undefined) response.setCookies = setCookies;
  return response;
}

export function textResponse(mimeType: string, body: Buffer | string): ResponseSpec {
  return { status: 200, mimeType, body: typeof body === "string" ? Buffer.from(body) : body };
}

export function getRequest(url: string, resourceType: string, source: CaptureSource, response: RequestSpec["response"]): RequestSpec {
  return { method: "GET", url, resourceType, source, response };
}

export function postJson(url: string, value: unknown, headers: HeaderList, response: ResponseSpec): RequestSpec {
  return {
    method: "POST",
    url,
    resourceType: "fetch",
    source: "document",
    headers: [{ name: "content-type", value: "application/json" }, ...headers],
    body: Buffer.from(JSON.stringify(value)),
    response,
  };
}
