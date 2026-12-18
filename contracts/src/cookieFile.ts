// The one cookie file codec (cookie-import-export spec 2.2, 2.3, D3). It
// parses and writes JSON and Netscape cookies.txt with no I/O. The core
// service and the MCP tools call it.

import { formatJsonCookies, parseJsonCookies } from "./cookieFileJson.ts";
import { formatNetscapeCookies, parseNetscapeCookies } from "./cookieFileNetscape.ts";
import type { CookieExport, CookieFileFormat, CookieFileFormatOption, ParsedCookieFile } from "./cookieFileTypes.ts";
import type { Cookie } from "./engineIpc.ts";

export {
  CookieFileError,
  type CookieExport,
  type CookieFileErrorCode,
  type CookieFileFormat,
  type CookieFileFormatOption,
  type ParsedCookieEntry,
  type ParsedCookieFile,
} from "./cookieFileTypes.ts";
export { NETSCAPE_HEADER } from "./cookieFileNetscape.ts";

const BYTE_ORDER_MARK = "\uFEFF";

export function detectCookieFileFormat(text: string): CookieFileFormat {
  const first = text.trimStart()[0];
  return first === "[" || first === "{" ? "json" : "netscape";
}

export function parseCookieFile(text: string, format: CookieFileFormatOption = "auto"): ParsedCookieFile {
  const body = text.startsWith(BYTE_ORDER_MARK) ? text.slice(1) : text;
  const resolved = format === "auto" ? detectCookieFileFormat(body) : format;
  return resolved === "json" ? parseJsonCookies(body) : parseNetscapeCookies(body);
}

// A filter entry example.com keeps example.com and its subdomains, the rule
// of clearCookies. No filter, or an empty one, keeps every cookie.
export function cookieMatchesDomains(cookie: Cookie, domains: readonly string[] | undefined): boolean {
  if (domains === undefined || domains.length === 0) return true;
  const host = cookie.domain.replace(/^\./, "").toLowerCase();
  return domains.some((entry) => {
    const domain = entry.trim().replace(/^\./, "").toLowerCase();
    return domain !== "" && (host === domain || host.endsWith(`.${domain}`));
  });
}

export function formatCookieFile(cookies: Cookie[], format: CookieFileFormat, domains?: string[]): CookieExport {
  const kept = cookies.filter((cookie) => cookieMatchesDomains(cookie, domains));
  if (format === "netscape") return formatNetscapeCookies(kept);
  return { text: formatJsonCookies(kept), count: kept.length, leftOut: { partitioned: 0, unrepresentable: 0, sameSiteLost: 0 } };
}
