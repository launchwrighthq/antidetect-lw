// The Netscape cookies.txt side of the cookie file codec (cookie-import-export
// spec 2.2, 2.3). A data line is domain, includeSubdomains, path, secure,
// expiry, name and value, split on tabs.

import type { CookieExportLeftOut } from "./cookieApi.ts";
import {
  CookieFileError,
  MILLISECOND_EXPIRY_FLOOR,
  millisecondNote,
  type CookieExport,
  type ParsedCookieEntry,
  type ParsedCookieFile,
} from "./cookieFileTypes.ts";
import type { Cookie } from "./engineIpc.ts";

export const NETSCAPE_HEADER = "# Netscape HTTP Cookie File";
const HTTP_ONLY_PREFIX = "#HttpOnly_";
const UNREPRESENTABLE = /[\t\r\n]/;

function parseLine(line: string, lineNumber: number, millis: { count: number }): ParsedCookieEntry | null {
  const httpOnly = line.startsWith(HTTP_ONLY_PREFIX);
  const body = httpOnly ? line.slice(HTTP_ONLY_PREFIX.length) : line;
  if (body.trim() === "" || (!httpOnly && line.startsWith("#"))) return null;
  const fields = body.split("\t");
  if (fields.length !== 7) return { index: lineNumber, name: "", domain: "", path: "", skip: "malformed_line" };
  const [domainField, subdomains, path, secure, expiryField, name, value] = fields as [string, string, string, string, string, string, string];
  const bare = domainField.replace(/^\.+/, "");
  const domain = subdomains.toUpperCase() === "TRUE" ? `.${bare}` : bare;
  const expiry = Number(expiryField);
  if (bare === "" || expiryField.trim() === "" || !Number.isFinite(expiry)) {
    return { index: lineNumber, name, domain, path, skip: "invalid_entry" };
  }
  let expires = expiry === 0 ? -1 : expiry;
  if (expires > MILLISECOND_EXPIRY_FLOOR) {
    millis.count += 1;
    expires /= 1000;
  }
  const cookie = { name, value, domain, path, expires, httpOnly, secure: secure.toUpperCase() === "TRUE", sameSite: "Unspecified" as const };
  return { index: lineNumber, name, domain, path, cookie };
}

// A file whose data lines are all malformed is not a cookie file. A file with
// no data line is an empty one.
export function parseNetscapeCookies(text: string): ParsedCookieFile {
  const millis = { count: 0 };
  const entries: ParsedCookieEntry[] = [];
  text.split(/\r?\n/).forEach((line, offset) => {
    const entry = parseLine(line, offset + 1, millis);
    if (entry) entries.push(entry);
  });
  const firstBad = entries[0];
  if (firstBad !== undefined && entries.every((entry) => entry.skip === "malformed_line")) {
    throw new CookieFileError("invalid_cookie_file", "the file is neither JSON nor Netscape cookies.txt", `line ${firstBad.index}`);
  }
  return { format: "netscape", entries, ignoredFields: [], notes: millis.count > 0 ? [millisecondNote(millis.count)] : [] };
}

function exportLine(cookie: Cookie): string {
  const domain = cookie.httpOnly ? `${HTTP_ONLY_PREFIX}${cookie.domain}` : cookie.domain;
  const expiry = cookie.expires < 0 ? 0 : Math.trunc(cookie.expires);
  const flag = (value: boolean): string => (value ? "TRUE" : "FALSE");
  return [domain, flag(cookie.domain.startsWith(".")), cookie.path, flag(cookie.secure), String(expiry), cookie.name, cookie.value].join("\t");
}

export function formatNetscapeCookies(cookies: Cookie[]): CookieExport {
  const leftOut: CookieExportLeftOut = { partitioned: 0, unrepresentable: 0, sameSiteLost: 0 };
  const lines = [NETSCAPE_HEADER];
  for (const cookie of cookies) {
    if (cookie.partitionKey) {
      leftOut.partitioned += 1;
      continue;
    }
    if ([cookie.name, cookie.value, cookie.domain, cookie.path].some((field) => UNREPRESENTABLE.test(field))) {
      leftOut.unrepresentable += 1;
      continue;
    }
    if (cookie.sameSite !== "Unspecified") leftOut.sameSiteLost += 1;
    lines.push(exportLine(cookie));
  }
  return { text: `${lines.join("\n")}\n`, count: lines.length - 1, leftOut };
}
