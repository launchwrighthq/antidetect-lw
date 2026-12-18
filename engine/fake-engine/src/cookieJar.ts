// The profile cookie store of agent-control spec 2.12 and browser-client spec
// 2.7. A navigation to an http or https URL stores two cookies for its host: an
// httpOnly session cookie and a persistent domain cookie that script can read.
// setCookies writes through set, with the Chromium exclusion names as reasons.
// The store keys a cookie on name, domain, path and partition, and keeps at
// most SITE_COOKIE_LIMIT per site, as Chromium does (cookie-import spec 2.4).

import type { ClearCookiesParams, Cookie, CookieInput, CookiePartitionKey, SetCookieResult } from "@antidetect/contracts";

// 2033-05-18, seconds since the Unix epoch. A fixed value keeps tests stable.
const PERSISTENT_EXPIRES = 2_000_000_000;

// Chromium's per-domain cookie limit. A write past it evicts the oldest
// cookie of the site.
export const SITE_COOKIE_LIMIT = 180;

function parseHttpUrl(url: string): URL | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed : null;
}

// A domain with a leading dot also matches every subdomain. A domain with no
// dot is host-only.
function domainMatches(cookie: Cookie, host: string): boolean {
  if (!cookie.domain.startsWith(".")) return cookie.domain === host;
  return host === cookie.domain.slice(1) || host.endsWith(cookie.domain);
}

function matchesUrl(cookie: Cookie, url: URL): boolean {
  if (cookie.secure && url.protocol !== "https:") return false;
  return domainMatches(cookie, url.hostname) && url.pathname.startsWith(cookie.path);
}

// The cookies the response of a main document sets.
export function navigationCookies(url: string): Cookie[] {
  const parsed = parseHttpUrl(url);
  if (parsed === null) return [];
  const secure = parsed.protocol === "https:";
  const host = parsed.hostname;
  return [
    { name: "sid", value: `sid-${host}`, domain: host, path: "/", expires: -1, httpOnly: true, secure, sameSite: "Lax" },
    {
      name: "prefs",
      value: "theme=light",
      domain: `.${host}`,
      path: "/",
      expires: PERSISTENT_EXPIRES,
      httpOnly: false,
      secure,
      sameSite: secure ? "None" : "Unspecified",
    },
  ];
}

const DISALLOWED_CHARACTER = /[;\x00-\x1f\x7f]/;

function refusal(input: CookieInput, domain: string, path: string, reason: string): SetCookieResult {
  return { name: input.name, domain, path, ok: false, reason };
}

// The URL the cookie manager checks the cookie against: url, or one built
// from domain, path and secure.
function targetUrl(input: CookieInput): URL | null {
  if (input.url !== undefined) return parseHttpUrl(input.url);
  if (input.domain === undefined || input.domain.replace(/^\./, "") === "") return null;
  const scheme = input.secure === true ? "https" : "http";
  return parseHttpUrl(`${scheme}://${input.domain.replace(/^\./, "")}${input.path ?? "/"}`);
}

function hostMatchesDomain(host: string, domain: string): boolean {
  const bare = domain.replace(/^\./, "");
  return host === bare || host.endsWith(`.${bare}`);
}

function keyOf(cookie: Cookie): string {
  const partition = cookie.partitionKey ? `${cookie.partitionKey.topLevelSite}^${cookie.partitionKey.hasCrossSiteAncestor}` : "";
  return `${cookie.name}|${cookie.domain}|${cookie.path}|${partition}`;
}

// The last two labels of the domain stand in for the registrable site.
function siteOf(domain: string): string {
  return domain.replace(/^\./, "").split(".").slice(-2).join(".");
}

function validPartitionKey(key: CookiePartitionKey): boolean {
  return parseHttpUrl(key.topLevelSite) !== null && typeof key.hasCrossSiteAncestor === "boolean";
}

function copyCookie(cookie: Cookie): Cookie {
  return cookie.partitionKey ? { ...cookie, partitionKey: { ...cookie.partitionKey } } : { ...cookie };
}

export class CookieJar {
  private readonly cookies = new Map<string, Cookie>();

  recordNavigation(url: string): void {
    for (const cookie of navigationCookies(url)) this.put(cookie);
  }

  put(cookie: Cookie): void {
    this.store(cookie);
  }

  set(input: CookieInput, nowSeconds: number): SetCookieResult {
    const url = targetUrl(input);
    const path = input.path ?? "/";
    const domain = input.domain ?? url?.hostname ?? "";
    if (url === null) {
      const reason = input.url !== undefined && !/^https?:/.test(input.url) ? "EXCLUDE_NONCOOKIEABLE_SCHEME" : "EXCLUDE_INVALID_DOMAIN";
      return refusal(input, domain, path, reason);
    }
    if (input.name === "" && input.value === "") return refusal(input, domain, path, "EXCLUDE_NO_COOKIE_CONTENT");
    if (DISALLOWED_CHARACTER.test(input.name) || DISALLOWED_CHARACTER.test(input.value) || input.name.includes("=")) {
      return refusal(input, domain, path, "EXCLUDE_DISALLOWED_CHARACTER");
    }
    if (!hostMatchesDomain(url.hostname, domain)) return refusal(input, domain, path, "EXCLUDE_INVALID_DOMAIN");
    const secure = input.secure ?? false;
    if (secure && url.protocol !== "https:") return refusal(input, domain, path, "EXCLUDE_SECURE_ONLY");
    const sameSite = input.sameSite ?? "Unspecified";
    if (sameSite === "None" && !secure) return refusal(input, domain, path, "EXCLUDE_SAMESITE_NONE_INSECURE");
    const partitionKey = input.partitionKey;
    if (partitionKey !== undefined && !validPartitionKey(partitionKey)) return refusal(input, domain, path, "INVALID_INPUT: partitionKey");
    if (partitionKey !== undefined && !secure) return refusal(input, domain, path, "EXCLUDE_INVALID_PARTITIONED");
    const expires = input.expires ?? -1;
    const cookie: Cookie = { name: input.name, value: input.value, domain, path, expires, httpOnly: input.httpOnly ?? false, secure, sameSite };
    if (partitionKey !== undefined) {
      cookie.partitionKey = { topLevelSite: partitionKey.topLevelSite, hasCrossSiteAncestor: partitionKey.hasCrossSiteAncestor };
    }
    // A cookie that expired already deletes the stored one, as in Chromium.
    if (expires >= 0 && expires <= nowSeconds) this.cookies.delete(keyOf(cookie));
    else this.store(cookie);
    return { name: cookie.name, domain, path, ok: true };
  }

  // domain covers that domain and its subdomains.
  remove(params: ClearCookiesParams): number {
    let removed = 0;
    for (const [key, cookie] of this.cookies) {
      if (params.name !== undefined && cookie.name !== params.name) continue;
      if (params.domain !== undefined && !hostMatchesDomain(cookie.domain.replace(/^\./, ""), params.domain)) continue;
      this.cookies.delete(key);
      removed += 1;
    }
    return removed;
  }

  // The Cookie request header for a request to url, or undefined with no cookie.
  header(url: string): string | undefined {
    const cookies = this.list([url]);
    return cookies.length === 0 ? undefined : cookies.map((cookie) => `${cookie.name}=${cookie.value}`).join("; ");
  }

  // With no urls, every cookie. Otherwise the cookies a request to any of the
  // urls would carry, one per name, domain, path and partition: the store key.
  list(urls?: string[]): Cookie[] {
    const all = [...this.cookies.values()];
    if (urls === undefined) return all.map(copyCookie);
    const parsed = urls.map(parseHttpUrl).filter((url): url is URL => url !== null);
    return all.filter((cookie) => parsed.some((url) => matchesUrl(cookie, url))).map(copyCookie);
  }

  clear(): void {
    this.cookies.clear();
  }

  private store(cookie: Cookie): void {
    const key = keyOf(cookie);
    if (!this.cookies.has(key)) this.evictForSite(siteOf(cookie.domain));
    this.cookies.set(key, cookie);
  }

  // The map keeps insertion order, so the first cookie of the site is the oldest.
  private evictForSite(site: string): void {
    const keys = [...this.cookies].filter(([, stored]) => siteOf(stored.domain) === site).map(([key]) => key);
    for (const key of keys.slice(0, Math.max(0, keys.length - SITE_COOKIE_LIMIT + 1))) this.cookies.delete(key);
  }
}
