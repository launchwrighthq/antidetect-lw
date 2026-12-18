// The exit countries the IPRoyal account serves (programmable proxy spec A2). The
// residential API answers GET /v1/access/countries with a Bearer API token, which is
// not the gateway login. The list depends on the account settings, such as identity
// verification (docs.iproyal.com/proxies/residential/api/access).

import type { JsonHttpClient } from "../httpClient.ts";

const DEFAULT_BASE_URL = "https://resi-api.iproyal.com";
const TIMEOUT_MS = 15_000;

export async function listIproyalCountries(
  http: JsonHttpClient,
  apiToken: string,
  baseUrl: string = DEFAULT_BASE_URL,
): Promise<string[]> {
  const response = await http.getJson(`${baseUrl}/v1/access/countries`, {
    headers: { Authorization: `Bearer ${apiToken}` },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (response.status === 401 || response.status === 403) {
    throw new Error(`IPRoyal refused the API token with status ${response.status}; store a valid iproyal.apiToken`);
  }
  if (response.status !== 200) {
    throw new Error(`IPRoyal country list failed with status ${response.status}`);
  }
  const body = response.body as { countries?: unknown } | null;
  if (body === null || typeof body !== "object" || !Array.isArray(body.countries)) {
    throw new Error("IPRoyal country list has no countries array");
  }
  const codes = new Set<string>();
  for (const row of body.countries) {
    const code = (row as { code?: unknown } | null)?.code;
    if (typeof code === "string" && /^[A-Za-z]{2}$/.test(code)) codes.add(code.toUpperCase());
  }
  return [...codes].sort();
}
