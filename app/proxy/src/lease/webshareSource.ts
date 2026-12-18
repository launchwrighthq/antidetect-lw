// The built-in Webshare source (spec 2.6, D6). Webshare sells fixed addresses, so a
// lease has no expiresAt. Acquire picks a valid address in the country that the
// profile did not use recently. Renew picks an address other than the current one.

import { randomInt } from "node:crypto";
import type { JsonHttpClient } from "../httpClient.ts";
import { DEFAULT_PROVIDER_ACCOUNT, readAccountSecret, type ProviderAccount } from "./providerAccount.ts";
import type { Lease, LeaseRequest, ProxySource, SecretReader } from "./types.ts";

export interface WebshareSourceOptions {
  secrets: SecretReader;
  http: JsonHttpClient;
  // The account whose API key the source reads. Absent, the Default account.
  account?: ProviderAccount;
  baseUrl?: string;
  recentHosts?: (profileId: string) => Promise<string[]>;
  pick?: (count: number) => number;
  now?: () => number;
}

interface WebshareAddress {
  host: string;
  port: number;
  username: string;
  password: string;
  country: string;
}

const MAX_PAGES = 100;

export function createWebshareSource(options: WebshareSourceOptions): ProxySource {
  const baseUrl = options.baseUrl ?? "https://proxy.webshare.io";
  const pick = options.pick ?? randomInt;
  const now = options.now ?? Date.now;

  async function lease(request: LeaseRequest, excludedHost: string | null): Promise<Lease | null> {
    const addresses = await listAddresses(options.http, baseUrl, await readApiKey(options));
    const country = request.country?.toUpperCase();
    const candidates = addresses.filter(
      (address) => (country === undefined || address.country === country) && address.host !== excludedHost,
    );
    if (candidates.length === 0) return null;
    const recent = new Set(options.recentHosts ? await options.recentHosts(request.profileId) : []);
    const fresh = candidates.filter((address) => !recent.has(address.host));
    // Every address was used recently: a reused address is better than none.
    const pool = fresh.length > 0 ? fresh : candidates;
    const index = pick(pool.length);
    const chosen = pool[index];
    if (chosen === undefined) {
      throw new Error(`webshare source: pick returned ${index} for ${pool.length} addresses; fix the pick option`);
    }
    return {
      type: "HTTP",
      host: chosen.host,
      port: chosen.port,
      username: chosen.username,
      password: chosen.password,
      country: chosen.country,
      acquiredAt: now(),
    };
  }

  return {
    kind: "provider",
    name: "webshare",
    async acquire(request) {
      const result = await lease(request, null);
      if (result === null) {
        const where = request.country === undefined ? "the account" : `country ${request.country}`;
        throw new Error(`webshare source: no valid address in ${where}; buy one or change the country setting`);
      }
      return result;
    },
    renew: (current, _fault, request) => lease(request, current.host),
  };
}

// The countries of the valid addresses the account holds (programmable proxy spec A2).
export async function listWebshareCountries(
  options: Pick<WebshareSourceOptions, "secrets" | "http" | "baseUrl" | "account">,
): Promise<string[]> {
  const baseUrl = options.baseUrl ?? "https://proxy.webshare.io";
  const addresses = await listAddresses(options.http, baseUrl, await readApiKey(options));
  return [...new Set(addresses.map((address) => address.country))].sort();
}

function readApiKey(options: Pick<WebshareSourceOptions, "secrets" | "account">): Promise<string> {
  return readAccountSecret(options.secrets, "webshare", options.account ?? DEFAULT_PROVIDER_ACCOUNT, "apiKey");
}

async function listAddresses(http: JsonHttpClient, baseUrl: string, apiKey: string): Promise<WebshareAddress[]> {
  const origin = new URL(baseUrl).origin;
  const headers = { Authorization: `Token ${apiKey}` };
  const addresses: WebshareAddress[] = [];
  let url: string | null = `${baseUrl}/api/v2/proxy/list/?mode=direct&page_size=100`;
  for (let page = 0; url !== null && page < MAX_PAGES; page += 1) {
    const response = await http.getJson(url, { headers });
    if (response.status !== 200) {
      throw new Error(`webshare source: the proxy list failed with status ${response.status}`);
    }
    const body = asRecord(response.body, "the list response");
    if (!Array.isArray(body.results)) throw new Error("webshare source: the list response has no results array");
    for (const row of body.results) {
      const address = readAddress(row);
      if (address !== null) addresses.push(address);
    }
    url = readNextUrl(body.next, origin);
  }
  return addresses;
}

// The API key goes only to the origin of baseUrl, so a next URL elsewhere is refused.
function readNextUrl(next: unknown, origin: string): string | null {
  if (next === null || next === undefined) return null;
  if (typeof next !== "string" || !URL.canParse(next) || new URL(next).origin !== origin) {
    throw new Error(`webshare source: the next page URL is not on ${origin}; check the baseUrl option`);
  }
  return next;
}

function readAddress(row: unknown): WebshareAddress | null {
  const record = asRecord(row, "a proxy row");
  if (record.valid === false) return null;
  return {
    host: readString(record, "proxy_address"),
    port: readPort(record),
    username: readString(record, "username"),
    password: readString(record, "password"),
    country: readString(record, "country_code").toUpperCase(),
  };
}

function asRecord(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`webshare source: ${label} is not an object`);
  }
  return value as Record<string, unknown>;
}

function readString(record: Record<string, unknown>, field: string): string {
  const value = record[field];
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`webshare source: a proxy row has no string field ${field}`);
  }
  return value;
}

function readPort(record: Record<string, unknown>): number {
  const value = Number(record.port);
  if (!Number.isInteger(value) || value < 1 || value > 65535) {
    throw new Error("webshare source: a proxy row has no valid port field");
  }
  return value;
}
