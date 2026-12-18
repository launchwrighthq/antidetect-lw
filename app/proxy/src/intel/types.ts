// The shapes one IP intel source returns before the merge (spec D42). Each
// field is absent when the source does not answer it, so the merge can tell
// "said false" from "said nothing".

import type { JsonHttpClient } from "../httpClient.ts";

export interface SourceAnswer {
  // ISO 3166-1 alpha-2.
  country?: string;
  region?: string;
  city?: string;
  isp?: string;
  org?: string;
  // "AS" and the number, such as AS15169.
  asn?: string;
  geo?: { lat: number; lon: number };
  hosting?: boolean;
  mobile?: boolean;
  proxy?: boolean;
  vpn?: boolean;
  tor?: boolean;
}

export interface IntelSource {
  name: string;
  fetch(ip: string, http: JsonHttpClient, signal: AbortSignal): Promise<SourceAnswer>;
}

export type SourceResult =
  | { name: string; ok: true; answer: SourceAnswer }
  | { name: string; ok: false; note: string };
