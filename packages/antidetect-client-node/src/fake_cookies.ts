// The profile-wide cookie jar of FakeSession and its set_cookies and clear_cookies tools (browser-
// client spec 2.7). A cookie replaces the stored one of the same name, domain and path.

import type { ToolArgs } from "./driver.ts";
import { AntidetectError } from "./errors.ts";
import type { Handler } from "./fake_answers.ts";
import type { Cookie, CookieImportMode, CookieInput, SetCookieResult } from "./types/results.ts";

const COOKIE_DEFAULTS = { expires: -1, httpOnly: false, sameSite: "Unspecified" } as const;

export class FakeCookieJar {
  cookies: Cookie[] = [];

  tools(): Record<string, Handler> {
    return {
      set_cookies: (args) => this.#setCookies(args),
      clear_cookies: (args) => this.#clearCookies(args),
    };
  }

  /** Every cookie, or the cookies sent to one of urls. */
  matching(urls: readonly string[] | undefined): Cookie[] {
    if (urls === undefined) return [...this.cookies];
    const hosts = urls.map((url) => URL.parse(url)?.hostname ?? "");
    return this.cookies.filter((cookie) => hosts.some((host) => domainMatches(cookie.domain, host)));
  }

  set(cookie: CookieInput): SetCookieResult {
    const url = cookie.url ? URL.parse(cookie.url) : null;
    const domain = cookie.domain || url?.hostname || "";
    const path = cookie.path || "/";
    const secure = cookie.secure ?? url?.protocol === "https:";
    const { url: _url, ...fields } = cookie;
    const stored: Cookie = { ...COOKIE_DEFAULTS, ...fields, domain, path, secure };
    this.cookies = this.cookies.filter((held) => held.name !== stored.name || held.domain !== domain || held.path !== path);
    this.cookies.push(stored);
    return { name: stored.name, domain, path, ok: true };
  }

  /** Write an import into the jar. replace drops the cookies held before. */
  write(mode: CookieImportMode, cookies: readonly CookieInput[]): void {
    if (mode === "replace") this.cookies = [];
    for (const cookie of cookies) this.set(cookie);
  }

  #setCookies(args: ToolArgs): { results: SetCookieResult[] } {
    const cookies = args.cookies as CookieInput[];
    cookies.forEach((cookie, index) => {
      if (!cookie.url && !cookie.domain) throw new AntidetectError("invalid_argument", `cookies[${index}] needs a url or a domain`, 400);
    });
    return { results: cookies.map((cookie) => this.set(cookie)) };
  }

  #clearCookies(args: ToolArgs): { removed: number } {
    const name = typeof args.name === "string" ? args.name : null;
    const domain = typeof args.domain === "string" ? args.domain : null;
    const removed = (cookie: Cookie): boolean =>
      (name === null || cookie.name === name) && (domain === null || domainMatches(domain, cookie.domain.replace(/^\.+/, "")));
    const kept = this.cookies.filter((cookie) => !removed(cookie));
    const count = this.cookies.length - kept.length;
    this.cookies = kept;
    return { removed: count };
  }
}

function domainMatches(cookieDomain: string, host: string): boolean {
  const bare = cookieDomain.replace(/^\.+/, "");
  return host === bare || host.endsWith(`.${bare}`);
}
