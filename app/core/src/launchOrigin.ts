// The launch origin of a request (stop-all-restore spec 2.6, D12). The UI client
// sends x-antidetect-via: ui on every request. A request with a bearer token is an
// agent, whatever header it sends.

import type { FastifyRequest } from "fastify";
import { VIA_HEADER_NAME, type LaunchOrigin } from "@antidetect/contracts";

export function requestOrigin(request: Pick<FastifyRequest, "headers">): LaunchOrigin | undefined {
  const { headers } = request;
  if (headers.authorization) return undefined;
  return headers[VIA_HEADER_NAME] === "ui" ? "ui" : undefined;
}
