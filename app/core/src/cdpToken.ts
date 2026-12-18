// The secret of one CDP launch and the endpoint URLs that carry it
// (automation-port spec 2.4, D3). The token lives only in the launched session.
// No file and no log line holds it: a log names the path with redactCdpPath.

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { CdpEndpoint } from "@antidetect/contracts";

const TOKEN_BYTES = 32;

export function newCdpToken(): string {
  return randomBytes(TOKEN_BYTES).toString("base64url");
}

// Hashing first gives two equal-length buffers, so a guess of another length
// takes the same time as one of the right length.
export function safeEqual(a: string, b: string): boolean {
  const left = createHash("sha256").update(a, "utf8").digest();
  const right = createHash("sha256").update(b, "utf8").digest();
  return timingSafeEqual(left, right);
}

// The core's HTTP listen port. The service learns it only when the listener
// is bound, which can be port 0 in a test.
export interface ListenPort {
  get(): number | null;
  set(port: number): void;
}

export function createListenPort(initial: number | null = null): ListenPort {
  let port = initial;
  return {
    get: () => port,
    set: (value) => {
      port = value;
    },
  };
}

// The per-launch access of one profile: the token check and the endpoint.
export interface CdpAccess {
  readonly profileId: string;
  accepts(token: string): boolean;
  endpoint(connected: boolean): CdpEndpoint;
}

export function createCdpAccess(profileId: string, listenPort: () => number | null): CdpAccess {
  const token = newCdpToken();
  return {
    profileId,
    accepts: (candidate) => safeEqual(candidate, token),
    endpoint(connected: boolean): CdpEndpoint {
      const port = listenPort();
      if (port === null) throw new Error(`the CDP endpoint of profile ${profileId} has no port: the core HTTP listener is not bound`);
      const path = `127.0.0.1:${port}/cdp/${encodeURIComponent(profileId)}/${token}`;
      return { wsEndpoint: `ws://${path}`, httpEndpoint: `http://${path}`, connected };
    },
  };
}

// /cdp/<profileId>/<token>... becomes /cdp/<profileId>/<redacted>...; any other
// URL stays as it is.
export function redactCdpPath(url: string): string {
  return url.replace(/^(\/cdp\/[^/?#]*\/)[^/?#]*/u, "$1<redacted>");
}
