// Look up one exit IP in every IP intel source at once and merge the answers
// (spec D42). The core calls it directly, not through the proxy. Each source
// has its own deadline, and a failed source becomes a note in `sources`, so
// one slow or rate-limited source never fails the whole result.

import type { IpIntel } from "@antidetect/contracts";
import { createJsonHttpClient, type JsonHttpClient } from "../httpClient.ts";
import { ipApiComSource } from "./ipApiCom.ts";
import { ipinfoIoSource } from "./ipinfoIo.ts";
import { ipwhoIsSource } from "./ipwhoIs.ts";
import { mergeIntel } from "./merge.ts";
import type { IntelSource, SourceResult } from "./types.ts";

export const DEFAULT_INTEL_TIMEOUT_MS = 4000;

// The merge order: the flag source first, then the two location sources.
export const DEFAULT_INTEL_SOURCES: readonly IntelSource[] = [ipApiComSource, ipwhoIsSource, ipinfoIoSource];

export interface IpIntelLookup {
  lookup(ip: string): Promise<IpIntel>;
}

export interface IpIntelLookupOptions {
  http?: JsonHttpClient;
  sources?: readonly IntelSource[];
  timeoutMs?: number;
  now?: () => Date;
}

export function createIpIntelLookup(options: IpIntelLookupOptions = {}): IpIntelLookup {
  const http = options.http ?? createJsonHttpClient();
  const sources = options.sources ?? DEFAULT_INTEL_SOURCES;
  const timeoutMs = options.timeoutMs ?? DEFAULT_INTEL_TIMEOUT_MS;
  const now = options.now ?? (() => new Date());
  return {
    async lookup(ip) {
      const results = await Promise.all(sources.map((source) => ask(source, ip, http, timeoutMs)));
      return mergeIntel(ip, results, now().toISOString());
    },
  };
}

async function ask(source: IntelSource, ip: string, http: JsonHttpClient, timeoutMs: number): Promise<SourceResult> {
  try {
    const answer = await source.fetch(ip, http, AbortSignal.timeout(timeoutMs));
    return { name: source.name, ok: true, answer };
  } catch (error) {
    return { name: source.name, ok: false, note: failureNote(error, timeoutMs) };
  }
}

function failureNote(error: unknown, timeoutMs: number): string {
  if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
    return `no answer within ${timeoutMs} ms`;
  }
  return error instanceof Error ? error.message : String(error);
}
