// What the fake network answers for a document URL:
//   a host under .invalid   fails with ERR_NAME_NOT_RESOLVED
//   /status/<code>          answers with that HTTP status
//   /redirect               answers 302 to /landing of the same origin
//   any other http(s) URL   answers 200
// A URL that is not http or https makes no request and has no status.

export interface DocumentRoute {
  // The final URL after every redirect.
  url: string;
  redirects: { url: string; status: number }[];
  http: boolean;
  status?: number;
  netError?: string;
}

export function routeDocument(url: string): DocumentRoute {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { url, redirects: [], http: false };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return { url, redirects: [], http: false };
  if (parsed.hostname.endsWith(".invalid")) return { url, redirects: [], http: true, netError: "ERR_NAME_NOT_RESOLVED" };
  const status = /^\/status\/(\d{3})$/.exec(parsed.pathname);
  if (status?.[1] !== undefined) return { url, redirects: [], http: true, status: Number(status[1]) };
  if (parsed.pathname === "/redirect") {
    return { url: new URL("/landing", parsed.origin).toString(), redirects: [{ url, status: 302 }], http: true, status: 200 };
  }
  return { url, redirects: [], http: true, status: 200 };
}
