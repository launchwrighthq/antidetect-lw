// Fetches the search page and a detail page of the Chrome Web Store (extensions-marketplace spec
// 2.4, 2.5, 2.10). A redirect is followed on the store host only. From some regions the store
// redirects a browser user agent with no cookie to consent.google.com, and answers the curl user
// agent with the page. A redirect to another host is a failure with its
// status, never a page to parse.

import { readBodyUpTo, storeRequest, WebStoreStatusError, type StoreDeadlines } from "./storeRequest.ts";

export const STORE_PAGE_URL = "https://chromewebstore.google.com";
export const PAGE_DEADLINES: StoreDeadlines = { firstByteMs: 15_000, totalMs: 15_000 };
// A search page is 0.65 MB and a detail page 0.9 MB.
const PAGE_MAX_BYTES = 8 * 1024 * 1024;
const MAX_REDIRECTS = 5;
// "store-catalog/1.0", "node" and a Chrome user agent all get the consent redirect.
export const STORE_PAGE_USER_AGENT = "curl/8.5.0";

export interface StorePageClient {
  searchPage(query: string): Promise<string>;
  detailPage(id: string): Promise<string>;
}

export interface StorePageClientOptions {
  baseUrl?: string;
  chromeVersion: () => string;
  deadlines?: StoreDeadlines;
}

function redirectTarget(response: Response, from: URL): URL | null {
  if (response.status < 300 || response.status >= 400) return null;
  const location = response.headers.get("location");
  return location === null ? null : new URL(location, from);
}

export function createStorePageClient(options: StorePageClientOptions): StorePageClient {
  const base = options.baseUrl ?? STORE_PAGE_URL;
  const deadlines = options.deadlines ?? PAGE_DEADLINES;

  async function page(start: string, subject: string): Promise<string> {
    const chromeVersion = options.chromeVersion();
    let url = new URL(start);
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      const request = {
        fetch,
        url: url.href,
        chromeVersion,
        deadlines,
        subject,
        userAgent: STORE_PAGE_USER_AGENT,
        redirect: "manual" as const,
      };
      const answer = await storeRequest(request, async (response): Promise<string | URL> => {
        const target = redirectTarget(response, url);
        if (target !== null && target.origin === url.origin) return target;
        if (target !== null) throw new WebStoreStatusError(response.status, subject, `a redirect to ${target.host}`);
        if (response.status !== 200) throw new WebStoreStatusError(response.status, subject);
        const bytes = await readBodyUpTo(response, PAGE_MAX_BYTES);
        if (bytes === null) throw new WebStoreStatusError(response.status, subject, `a page over ${PAGE_MAX_BYTES} bytes`);
        return bytes.toString("utf8");
      });
      if (typeof answer === "string") return answer;
      url = answer;
    }
    throw new WebStoreStatusError(302, subject, `more than ${MAX_REDIRECTS} redirects`);
  }

  return {
    searchPage: (query) => page(`${base}/search/${encodeURIComponent(query)}?hl=en`, `search ${JSON.stringify(query)}`),
    detailPage: (id) => page(`${base}/detail/${id}?hl=en`, `the detail page of extension ${id}`),
  };
}
