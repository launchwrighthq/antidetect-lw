// Fetch and parse a provider endpoint list. One spec per provider names the URL,
// the auth header, the array key and the field names the provider returns, so
// each provider file stays a short declaration.

import type { ProxyConfig } from "@antidetect/contracts";
import type { JsonHttpClient } from "../httpClient.ts";
import type { ProviderEndpoint, ProxyProvider } from "./types.ts";

export interface ProviderListSpec {
  provider: ProxyProvider;
  url: string;
  authHeader: { name: string; value: string };
  arrayKey: string;
  hostField: string;
  portField: string;
  userField?: string;
  type: ProxyConfig["type"];
}

// Append one query parameter to a URL, choosing "?" or "&" by what the URL
// already holds. An empty value leaves the URL unchanged, so a provider requests
// a country only when one is given (R28).
export function withQueryParam(url: string, name: string, value: string | undefined): string {
  if (value === undefined || value.length === 0) return url;
  const separator = url.includes("?") ? "&" : "?";
  return `${url}${separator}${name}=${encodeURIComponent(value)}`;
}

// Throws a named error for a provider answer outside 2xx.
export function checkProviderStatus(provider: ProxyProvider, status: number, what = "endpoint list"): void {
  if (status === 401 || status === 403) throw new Error(`${provider} rejected the API key`);
  if (status < 200 || status >= 300) throw new Error(`${provider} ${what} failed with status ${status}`);
}

export async function fetchProviderList(http: JsonHttpClient, spec: ProviderListSpec): Promise<ProviderEndpoint[]> {
  const response = await http.getJson(spec.url, { headers: { [spec.authHeader.name]: spec.authHeader.value } });
  checkProviderStatus(spec.provider, response.status);
  return readArray(response.body, spec.arrayKey, spec.provider).map((row) => toEndpoint(row, spec));
}

function toEndpoint(row: unknown, spec: ProviderListSpec): ProviderEndpoint {
  const record = asRecord(row, spec.provider);
  const endpoint: ProviderEndpoint = {
    provider: spec.provider,
    type: spec.type,
    host: readString(record, spec.hostField, spec.provider),
    port: readNumber(record, spec.portField, spec.provider),
  };
  if (spec.userField !== undefined) {
    const user = record[spec.userField];
    if (typeof user === "string" && user.length > 0) endpoint.username = user;
  }
  return endpoint;
}

function readArray(body: unknown, key: string, provider: ProxyProvider): unknown[] {
  if (Array.isArray(body)) return body;
  if (typeof body === "object" && body !== null) {
    const value = (body as Record<string, unknown>)[key];
    if (Array.isArray(value)) return value;
  }
  throw new Error(`${provider} response had no ${key} array`);
}

function asRecord(row: unknown, provider: ProxyProvider): Record<string, unknown> {
  if (typeof row !== "object" || row === null || Array.isArray(row)) {
    throw new Error(`${provider} returned a non-object endpoint`);
  }
  return row as Record<string, unknown>;
}

function readString(record: Record<string, unknown>, field: string, provider: ProxyProvider): string {
  const value = record[field];
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`${provider} endpoint missing string field ${field}`);
  }
  return value;
}

function readNumber(record: Record<string, unknown>, field: string, provider: ProxyProvider): number {
  const value = record[field];
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim().length > 0 && Number.isFinite(Number(value))) {
    return Number(value);
  }
  throw new Error(`${provider} endpoint missing number field ${field}`);
}
