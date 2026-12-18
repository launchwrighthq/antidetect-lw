// The local TOR SOCKS endpoint as "host:port" (app spec 2.5 option 3). The
// Settings field holds it, and ANTIDETECT_TOR_SOCKS overrides the field.

import type { TorEndpoint } from "./sessionManager.ts";

// null for a value that is not host:port with a port from 1 to 65535.
export function parseTorEndpoint(value: string): TorEndpoint | null {
  const lastColon = value.lastIndexOf(":");
  if (lastColon <= 0) return null;
  const host = value.slice(0, lastColon);
  const port = Number(value.slice(lastColon + 1));
  if (!Number.isInteger(port) || port <= 0 || port > 65535) return null;
  return { host, port };
}
