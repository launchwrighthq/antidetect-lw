// IPRoyal residential import (docs.iproyal.com/proxies/residential/api). The API
// lists proxies for a sub-user only: GET /v1/residential-subusers gives each hash,
// then POST /v1/access/generate-proxy-list gives one proxy line per sub-user on
// the geo.iproyal.com gateway. The location rides in the password, so the
// username stays the sub-user login. The password is not kept: an endpoint
// carries no password, and no message repeats it.

import type { JsonHttpClient, JsonPostClient } from "../httpClient.ts";
import { checkProviderStatus } from "./list.ts";
import type { ProviderEndpoint, ProviderImport } from "./types.ts";

const DEFAULT_BASE_URL = "https://resi-api.iproyal.com";
const GATEWAY = "geo.iproyal.com";
const LINE_FORMAT = "{hostname}:{port}:{username}:{password}";
const SUBUSER_PAGE_SIZE = 100;

interface Subuser {
  hash: string;
  username: string;
}

function subusersOf(body: unknown): Subuser[] {
  const data = (body as { data?: unknown } | null)?.data;
  if (!Array.isArray(data)) throw new Error("iproyal sub-user list had no data array");
  return data.map((row: unknown) => {
    const { hash, username } = (row ?? {}) as Record<string, unknown>;
    if (typeof hash !== "string" || typeof username !== "string") {
      throw new Error("iproyal sub-user has no hash or no username");
    }
    return { hash, username };
  });
}

function endpointOf(line: unknown, subuser: Subuser): ProviderEndpoint {
  const [host = "", portText = "", username = ""] = typeof line === "string" ? line.split(":") : [];
  const port = Number(portText);
  if (host === "" || username === "" || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(
      `iproyal proxy line for sub-user ${subuser.username} is not host:port:username:password with a port from 1 to 65535 (host ${JSON.stringify(host)}, port ${JSON.stringify(portText)})`,
    );
  }
  return { provider: "iproyal", type: "HTTP", host, port, username };
}

export function createIproyalClient(http: JsonHttpClient & JsonPostClient, baseUrl: string = DEFAULT_BASE_URL): ProviderImport {
  return {
    async listEndpoints(apiKey: string, country?: string): Promise<ProviderEndpoint[]> {
      const headers = { Authorization: `Bearer ${apiKey}` };
      const listed = await http.getJson(`${baseUrl}/v1/residential-subusers?page=1&per_page=${SUBUSER_PAGE_SIZE}`, { headers });
      checkProviderStatus("iproyal", listed.status, "sub-user list");
      const subusers = subusersOf(listed.body);
      if (subusers.length === 0) {
        throw new Error(
          "iproyal lists proxies for sub-users only, and this account has none; create a sub-user in the IPRoyal dashboard, then import again",
        );
      }
      const endpoints: ProviderEndpoint[] = [];
      for (const subuser of subusers) {
        const body = {
          format: LINE_FORMAT,
          hostname: GATEWAY,
          port: "http|https",
          rotation: "random",
          subuser_hash: subuser.hash,
          proxy_count: 1,
          ...(country ? { location: `_country-${country.toLowerCase()}` } : {}),
        };
        const generated = await http.postJson(`${baseUrl}/v1/access/generate-proxy-list`, body, { headers });
        checkProviderStatus("iproyal", generated.status, "proxy list");
        if (!Array.isArray(generated.body)) throw new Error("iproyal proxy list is not a JSON array");
        endpoints.push(...generated.body.map((line: unknown) => endpointOf(line, subuser)));
      }
      return endpoints;
    },
  };
}
