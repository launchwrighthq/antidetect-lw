// The Host checks. A DNS-rebinding page reaches the local port under its own host
// name. On a loopback bind every route answers only the name 127.0.0.1, localhost
// or [::1] (cookie spec A3). The cookie routes (cookie spec D12) and the secret value
// routes (proxy screen accounts spec D5) also need the core port, on every bind.
// Anything else is 403 forbidden_host. With no known port (a test that injects with
// no socket), the port check reads the host name only.

import type { FastifyRequest } from "fastify";
import { isLocalHost } from "@antidetect/contracts";
import { HttpError } from "./errors.ts";

export function localHostGuard(corePort: () => number | undefined): (request: FastifyRequest) => Promise<void> {
  return async (request) => {
    const port = corePort() ?? request.socket.localPort;
    if (!isLocalHost(request.headers.host, port)) {
      throw new HttpError(403, "this route answers only 127.0.0.1, localhost or [::1] with the core port", {
        code: "forbidden_host",
      });
    }
  };
}

// The name only: an SSH forward or the UI dev proxy reaches the core under another port.
// The CDP routes keep their own stricter check and its code cdp_bad_host (automation-port 2.4).
export async function localNameGuard(request: FastifyRequest): Promise<void> {
  if (request.url.startsWith("/cdp/") || isLocalHost(request.headers.host, undefined)) return;
  throw new HttpError(403, "this core answers only the Host name 127.0.0.1, localhost or [::1]", {
    code: "forbidden_host",
  });
}
