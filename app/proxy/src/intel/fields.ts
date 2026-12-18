// Read one typed field of a source's JSON body. An empty string reads as absent.

import type { HttpResponse } from "../httpClient.ts";

export type JsonRecord = Record<string, unknown>;

export function text(record: JsonRecord, key: string): string | undefined {
  const value = record[key];
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

export function flag(record: JsonRecord, key: string): boolean | undefined {
  const value = record[key];
  return typeof value === "boolean" ? value : undefined;
}

export function point(lat: unknown, lon: unknown): { lat: number; lon: number } | undefined {
  return typeof lat === "number" && typeof lon === "number" && Number.isFinite(lat) && Number.isFinite(lon)
    ? { lat, lon }
    : undefined;
}

// The first token of "AS15169 Google LLC", when it is an AS number.
export function asnPrefix(value: string | undefined): string | undefined {
  const token = value?.split(/\s+/)[0];
  return token && /^AS\d+$/i.test(token) ? token.toUpperCase() : undefined;
}

// A 2xx JSON object body, or an error that names the source and the status.
export function objectBody(source: string, response: HttpResponse): JsonRecord {
  if (response.status === 429) throw new Error(`${source} rate limit reached (HTTP 429)`);
  if (response.status < 200 || response.status >= 300) throw new Error(`${source} answered HTTP ${response.status}`);
  if (typeof response.body !== "object" || response.body === null || Array.isArray(response.body)) {
    throw new Error(`${source} answered with no JSON object`);
  }
  return response.body as JsonRecord;
}
