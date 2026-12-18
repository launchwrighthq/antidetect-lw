// The checks of every CDP request, in the order of automation-port spec 2.4
// (D4). A web page's WebSocket always sends Origin, and DNS rebinding sends a
// foreign Host. A wrong token answers like a profile with the switch off, so a
// guess learns nothing.

import type { CdpAccess } from "./cdpToken.ts";

export interface CdpGuardRequest {
  peerAddress: string | undefined;
  host: string | undefined;
  origin: string | undefined;
  profileId: string;
  token: string;
}

export interface CdpGuardTarget {
  access: CdpAccess;
  busy: boolean;
}

export interface CdpRefusal {
  status: 403 | 404 | 409;
  code: "cdp_not_loopback" | "cdp_bad_host" | "cdp_origin_refused" | "cdp_off" | "cdp_busy";
  message: string;
}

const LOOPBACK_PEERS: ReadonlySet<string> = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

export function loopbackHosts(port: number): ReadonlySet<string> {
  return new Set([`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`]);
}

// target is the running session of the profile with the switch on, else undefined.
export function checkCdpRequest(
  request: CdpGuardRequest,
  port: number | null,
  target: CdpGuardTarget | undefined,
): CdpRefusal | null {
  if (request.peerAddress === undefined || !LOOPBACK_PEERS.has(request.peerAddress)) {
    return { status: 403, code: "cdp_not_loopback", message: "the CDP endpoint answers loopback peers only" };
  }
  if (port === null || request.host === undefined || !loopbackHosts(port).has(request.host.toLowerCase())) {
    return { status: 403, code: "cdp_bad_host", message: `the Host header must be 127.0.0.1:${port}, localhost:${port} or [::1]:${port}` };
  }
  if (request.origin !== undefined) {
    return { status: 403, code: "cdp_origin_refused", message: "a request with an Origin header comes from a web page; the CDP endpoint refuses it" };
  }
  if (!target || !target.access.accepts(request.token)) {
    return { status: 404, code: "cdp_off", message: `profile ${request.profileId} has no open CDP endpoint at this URL` };
  }
  if (target.busy) {
    return { status: 409, code: "cdp_busy", message: `another CDP client holds profile ${request.profileId}; one client at a time` };
  }
  return null;
}
