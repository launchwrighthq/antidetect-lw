// Read the proxy exit IP (spec section 2.5, rule 4). The reader fetches an IP
// echo endpoint through the proxy dispatcher, so the address it reads is the
// proxy exit, not the local address.

import type { Dispatcher } from "undici";
import type { JsonHttpClient } from "./httpClient.ts";

export interface ExitIpReader {
  read(dispatcher?: Dispatcher): Promise<string>;
}

export interface ExitIpReaderOptions {
  echoUrl: string;
  http: JsonHttpClient;
}

export function createExitIpReader(options: ExitIpReaderOptions): ExitIpReader {
  return {
    async read(dispatcher) {
      const response = await options.http.getJson(options.echoUrl, { dispatcher });
      if (response.status < 200 || response.status >= 300) {
        throw new Error(`exit-IP read failed with status ${response.status}`);
      }
      const ip = extractIp(response.body);
      if (ip === undefined) {
        throw new Error("exit-IP response had no ip field");
      }
      return ip;
    },
  };
}

function extractIp(body: unknown): string | undefined {
  if (typeof body === "string" && body.length > 0) return body.trim();
  if (typeof body !== "object" || body === null) return undefined;
  const record = body as Record<string, unknown>;
  for (const value of [record.ip, record.origin, record.query]) {
    if (typeof value === "string" && value.length > 0) return value.trim();
  }
  return undefined;
}
