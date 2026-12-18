// The cookie file import and export of FakeClient (cookie-import-export spec 2.11). A small codec
// stands in for the core one: JSON arrays, an object with a cookies array, and Netscape lines. It
// gives the report shape of the core with no country or size checks, so a consumer test can drive
// both methods and read the jar.

import { writePrivateFile, type CookieExportResult, type CookiePath } from "./cookie_files.ts";
import type { Cookie, CookieExportLeftOut, CookieFileFormat, CookieImportMode, CookieImportReport, CookieInput, CookieReportStatus, CookieSameSite } from "./types/results.ts";
import { isRecord } from "./values.ts";

const SAME_SITE: Record<string, CookieSameSite> = { no_restriction: "None", none: "None", lax: "Lax", strict: "Strict", unspecified: "Unspecified" };
const EXTENSION_SAME_SITE: Record<CookieSameSite, string> = { None: "no_restriction", Lax: "lax", Strict: "strict", Unspecified: "unspecified" };
const NETSCAPE_HEADER = "# Netscape HTTP Cookie File";
const HTTP_ONLY_PREFIX = "#HttpOnly_";
const STATUSES: readonly CookieReportStatus[] = ["ready", "written", "refused", "skipped", "evicted"];

/** One input of a file: the cookie it gives, or the reason it gives none. */
export interface FileEntry {
  index: number;
  name: string;
  domain: string;
  path: string;
  cookie?: CookieInput;
  reason?: string;
  status?: CookieReportStatus;
}

/** The file format and one entry per input. */
export function parseCookieFile(data: Buffer, format: string): [CookieFileFormat, FileEntry[]] {
  const text = data.toString("utf8").replace(/^\uFEFF/, "");
  if (format === "json" || (format === "auto" && /^\s*[[{]/.test(text))) {
    const parsed: unknown = JSON.parse(text);
    const items: unknown[] = isRecord(parsed) ? (Array.isArray(parsed.cookies) ? parsed.cookies : []) : (parsed as unknown[]);
    return ["json", items.map((item, index) => jsonEntry(index, item))];
  }
  const entries = text.split(/\r\n|\r|\n/).map((line, at) => netscapeEntry(at + 1, line));
  return ["netscape", entries.filter((entry): entry is FileEntry => entry !== null)];
}

/** Each entry with a cookie gets status, each other entry skipped. */
export function withStatus(entries: readonly FileEntry[], status: CookieReportStatus): FileEntry[] {
  return entries.map((entry) => ({ ...entry, status: entry.cookie === undefined ? "skipped" : status }));
}

export function report(state: CookieImportReport["state"], format: CookieFileFormat, mode: CookieImportMode, entries: readonly FileEntry[]): CookieImportReport {
  const rows = entries.map(({ index, name, domain, path, status, reason }) => ({ index, name, domain, path, status: status ?? "skipped", ...(reason === undefined ? {} : { reason }) }));
  const counts = Object.fromEntries(STATUSES.map((status) => [status, rows.filter((row) => row.status === status).length]));
  return { state, format, mode, entries: rows, summary: { ...(counts as Record<CookieReportStatus, number>), warnings: [] } };
}

/** Write the cookies as the core export does, with mode 0600, and return path, count and leftOut. */
export async function exportFile(cookies: readonly Cookie[], path: CookiePath, pathText: string, format: CookieFileFormat, domains: readonly string[] | undefined): Promise<CookieExportResult> {
  const kept = cookies.filter((cookie) => domains === undefined || domains.some((domain) => domainMatches(cookie.domain, domain)));
  const leftOut: CookieExportLeftOut = { partitioned: 0, unrepresentable: 0, sameSiteLost: 0 };
  let text: string;
  let count: number;
  if (format === "json") {
    text = JSON.stringify(kept.map(extensionShape), null, 2);
    count = kept.length;
  } else {
    const lines = [NETSCAPE_HEADER];
    for (const cookie of kept) {
      if (cookie.partitionKey) {
        leftOut.partitioned += 1;
      } else if (/[\t\r\n]/.test(cookie.name + cookie.value)) {
        leftOut.unrepresentable += 1;
      } else {
        lines.push(netscapeLine(cookie));
        if ((cookie.sameSite ?? "Unspecified") !== "Unspecified") leftOut.sameSiteLost += 1;
      }
    }
    text = `${lines.join("\n")}\n`;
    count = lines.length - 1;
  }
  await writePrivateFile(path, Buffer.from(text));
  return { path: pathText, count, leftOut };
}

function jsonEntry(index: number, item: unknown): FileEntry {
  const fields = isRecord(item) ? item : {};
  const { name, value } = fields;
  const domain = typeof fields.domain === "string" ? fields.domain : "";
  const path = typeof fields.path === "string" && fields.path ? fields.path : "/";
  const entry: FileEntry = { index, name: typeof name === "string" ? name : "", domain, path };
  if (typeof name !== "string" || typeof value !== "string" || !(domain || fields.url)) return { ...entry, reason: "invalid_entry" };
  const expires = fields.expirationDate ?? fields.expires ?? -1;
  const cookie: CookieInput = {
    name,
    value,
    domain,
    path,
    expires: fields.session ? -1 : Number(expires),
    httpOnly: Boolean(fields.httpOnly),
    secure: Boolean(fields.secure),
    sameSite: SAME_SITE[String(fields.sameSite ?? "").toLowerCase()] ?? "Unspecified",
  };
  if (isRecord(fields.partitionKey)) cookie.partitionKey = fields.partitionKey as unknown as CookieInput["partitionKey"];
  if (!domain) cookie.url = String(fields.url);
  return { ...entry, cookie };
}

function netscapeEntry(index: number, raw: string): FileEntry | null {
  const httpOnly = raw.startsWith(HTTP_ONLY_PREFIX);
  const line = httpOnly ? raw.slice(HTTP_ONLY_PREFIX.length) : raw;
  if (!httpOnly && (!line.trim() || line.startsWith("#"))) return null;
  const fields = line.split("\t");
  const expiry = Number(fields[4]);
  if (fields.length !== 7 || !Number.isInteger(expiry)) return { index, name: "", domain: "", path: "", reason: "malformed_line" };
  const [domain = "", , path = "", secure, , name = "", value = ""] = fields;
  const cookie: CookieInput = { name, value, domain, path, expires: expiry || -1, httpOnly, secure: secure === "TRUE", sameSite: "Unspecified" };
  return { index, name, domain, path, cookie };
}

function extensionShape(cookie: Cookie): Record<string, unknown> {
  const session = (cookie.expires ?? -1) === -1;
  const shape: Record<string, unknown> = {
    name: cookie.name,
    value: cookie.value,
    domain: cookie.domain,
    path: cookie.path,
    hostOnly: !cookie.domain.startsWith("."),
    secure: Boolean(cookie.secure),
    httpOnly: Boolean(cookie.httpOnly),
    sameSite: EXTENSION_SAME_SITE[cookie.sameSite ?? "Unspecified"] ?? "unspecified",
    session,
  };
  if (!session) shape.expirationDate = cookie.expires;
  if (cookie.partitionKey) shape.partitionKey = cookie.partitionKey;
  return shape;
}

function netscapeLine(cookie: Cookie): string {
  const expires = cookie.expires ?? -1;
  return [
    (cookie.httpOnly ? HTTP_ONLY_PREFIX : "") + cookie.domain,
    cookie.domain.startsWith(".") ? "TRUE" : "FALSE",
    cookie.path,
    cookie.secure ? "TRUE" : "FALSE",
    String(expires === -1 ? 0 : Math.trunc(expires)),
    cookie.name,
    cookie.value,
  ].join("\t");
}

function domainMatches(cookieDomain: string, wanted: string): boolean {
  const bare = cookieDomain.replace(/^\.+/, "");
  return bare === wanted || bare.endsWith(`.${wanted}`);
}
