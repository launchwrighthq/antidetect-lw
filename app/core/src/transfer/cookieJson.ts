// The cookies.json entry of an archive (profile-backup-transfer spec 2.2) in the
// JSON export format of cookie-import-export spec 2.3. When that spec lands its
// own codec, it replaces toCookieJson.

import type { Cookie, CookieSameSite } from "@antidetect/contracts";

export type CookieJsonSameSite = "no_restriction" | "lax" | "strict" | "unspecified";

export interface CookiePartitionKey {
  topLevelSite: string;
  hasCrossSiteAncestor: boolean;
}

export interface CookieJsonEntry {
  name: string;
  value: string;
  domain: string;
  path: string;
  hostOnly: boolean;
  secure: boolean;
  httpOnly: boolean;
  sameSite: CookieJsonSameSite;
  session: boolean;
  expirationDate?: number;
  partitionKey?: CookiePartitionKey;
}

const SAME_SITE: Record<CookieSameSite, CookieJsonSameSite> = {
  None: "no_restriction",
  Lax: "lax",
  Strict: "strict",
  Unspecified: "unspecified",
};

// A Cookie with the optional partitionKey of cookie-import-export spec 2.4.
type EngineCookie = Cookie & { partitionKey?: CookiePartitionKey };

function toEntry(cookie: EngineCookie): CookieJsonEntry {
  const session = cookie.expires < 0;
  const entry: CookieJsonEntry = {
    name: cookie.name,
    value: cookie.value,
    domain: cookie.domain,
    path: cookie.path,
    hostOnly: !cookie.domain.startsWith("."),
    secure: cookie.secure,
    httpOnly: cookie.httpOnly,
    sameSite: SAME_SITE[cookie.sameSite],
    session,
  };
  if (!session) entry.expirationDate = cookie.expires;
  if (cookie.partitionKey) entry.partitionKey = cookie.partitionKey;
  return entry;
}

export function toCookieJson(cookies: readonly Cookie[]): CookieJsonEntry[] {
  return cookies.map(toEntry);
}
