// The JSON side of the cookie file codec: the extension shape, the engine
// Cookie shape and a Playwright storageState object (cookie-import-export
// spec 2.2, 2.3).

import {
  CookieFileError,
  MILLISECOND_EXPIRY_FLOOR,
  millisecondNote,
  type ParsedCookieEntry,
  type ParsedCookieFile,
} from "./cookieFileTypes.ts";
import type { Cookie, CookieInput, CookiePartitionKey, CookieSameSite } from "./engineIpc.ts";

const KNOWN_FIELDS = new Set([
  "name",
  "value",
  "domain",
  "hostOnly",
  "path",
  "expirationDate",
  "expires",
  "session",
  "secure",
  "httpOnly",
  "sameSite",
  "partitionKey",
  "url",
]);

const SAME_SITE: Record<string, CookieSameSite> = {
  no_restriction: "None",
  none: "None",
  lax: "Lax",
  strict: "Strict",
  unspecified: "Unspecified",
};

const SAME_SITE_OUT: Record<CookieSameSite, string> = {
  None: "no_restriction",
  Lax: "lax",
  Strict: "strict",
  Unspecified: "unspecified",
};

type JsonObject = Record<string, unknown>;

class InvalidEntry extends Error {}

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function syntaxPosition(message: string): string | undefined {
  const position = /position (\d+)/.exec(message);
  if (position) return `position ${position[1]}`;
  const lineColumn = /line (\d+) column (\d+)/.exec(message);
  return lineColumn ? `line ${lineColumn[1]} column ${lineColumn[2]}` : undefined;
}

function readJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new CookieFileError("invalid_cookie_file", `the file is not valid JSON: ${message}`, syntaxPosition(message));
  }
}

function optionalString(entry: JsonObject, field: string): string | undefined {
  const value = entry[field];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") throw new InvalidEntry(`${field} is not a string`);
  return value;
}

function optionalNumber(entry: JsonObject, field: string): number | undefined {
  const value = entry[field];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "number" || !Number.isFinite(value)) throw new InvalidEntry(`${field} is not a number`);
  return value;
}

function readSameSite(entry: JsonObject): CookieSameSite {
  const value = optionalString(entry, "sameSite");
  if (value === undefined) return "Unspecified";
  const mapped = SAME_SITE[value.toLowerCase()];
  if (mapped === undefined) throw new InvalidEntry(`sameSite ${value} is unknown`);
  return mapped;
}

function readPartitionKey(entry: JsonObject): CookiePartitionKey | undefined {
  const value = entry.partitionKey;
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value === "string") return { topLevelSite: value, hasCrossSiteAncestor: false };
  if (!isObject(value) || typeof value.topLevelSite !== "string") throw new InvalidEntry("partitionKey has no topLevelSite");
  const cross = value.hasCrossSiteAncestor;
  if (cross !== undefined && typeof cross !== "boolean") throw new InvalidEntry("hasCrossSiteAncestor is not a boolean");
  return { topLevelSite: value.topLevelSite, hasCrossSiteAncestor: cross === true };
}

// expirationDate wins over expires; session forces a session cookie.
function readExpiry(entry: JsonObject, millis: { count: number }): number {
  const expirationDate = optionalNumber(entry, "expirationDate");
  const expires = optionalNumber(entry, "expires");
  if (entry.session === true) return -1;
  const raw = expirationDate ?? expires;
  if (raw === undefined || raw === -1) return -1;
  if (raw <= MILLISECOND_EXPIRY_FLOOR) return raw;
  millis.count += 1;
  return raw / 1000;
}

function readUrl(value: string | undefined): URL | undefined {
  if (value === undefined) return undefined;
  try {
    return new URL(value);
  } catch {
    throw new InvalidEntry(`url ${value} does not parse`);
  }
}

function applyHostOnly(domain: string, hostOnly: unknown): string {
  if (hostOnly === true) return domain.replace(/^\.+/, "");
  if (hostOnly === false && domain !== "" && !domain.startsWith(".")) return `.${domain}`;
  return domain;
}

function readCookie(entry: JsonObject, millis: { count: number }): CookieInput {
  const name = optionalString(entry, "name");
  const value = optionalString(entry, "value");
  if (name === undefined || value === undefined) throw new InvalidEntry("name or value is missing");
  const urlText = optionalString(entry, "url");
  const url = readUrl(urlText);
  const domainText = optionalString(entry, "domain") ?? url?.hostname;
  if (domainText === undefined || domainText === "") throw new InvalidEntry("neither domain nor url is given");
  const secureField = entry.secure;
  const cookie: CookieInput = {
    name,
    value,
    domain: applyHostOnly(domainText, entry.hostOnly),
    path: optionalString(entry, "path") ?? url?.pathname ?? "/",
    expires: readExpiry(entry, millis),
    httpOnly: entry.httpOnly === true,
    secure: typeof secureField === "boolean" ? secureField : url?.protocol === "https:",
    sameSite: readSameSite(entry),
  };
  const partitionKey = readPartitionKey(entry);
  if (partitionKey) cookie.partitionKey = partitionKey;
  if (urlText !== undefined) cookie.url = urlText;
  return cookie;
}

function textField(entry: unknown, field: string): string {
  return isObject(entry) && typeof entry[field] === "string" ? entry[field] : "";
}

function parseEntry(entry: unknown, index: number, millis: { count: number }): ParsedCookieEntry {
  const invalid: ParsedCookieEntry = {
    index,
    name: textField(entry, "name"),
    domain: textField(entry, "domain"),
    path: textField(entry, "path"),
    skip: "invalid_entry",
  };
  if (!isObject(entry)) return invalid;
  try {
    const cookie = readCookie(entry, millis);
    return { index, name: cookie.name, domain: cookie.domain ?? "", path: cookie.path ?? "/", cookie };
  } catch (error) {
    if (error instanceof InvalidEntry) return invalid;
    throw error;
  }
}

function cookieArray(root: unknown, notes: string[]): unknown[] {
  if (Array.isArray(root)) return root;
  if (!isObject(root)) throw new CookieFileError("invalid_cookie_file", "the JSON is neither an array nor an object");
  const cookies = root.cookies;
  if (!Array.isArray(cookies)) throw new CookieFileError("invalid_cookie_file", "the JSON object has no cookies array");
  const others = Object.keys(root).filter((key) => key !== "cookies");
  if (others.length > 0) notes.push(`The import ignored the keys ${others.join(", ")} of the JSON object.`);
  return cookies;
}

export function parseJsonCookies(text: string): ParsedCookieFile {
  const notes: string[] = [];
  const items = cookieArray(readJson(text), notes);
  const millis = { count: 0 };
  const ignored = new Set<string>();
  const entries = items.map((item, index) => {
    if (isObject(item)) for (const key of Object.keys(item)) if (!KNOWN_FIELDS.has(key)) ignored.add(key);
    return parseEntry(item, index, millis);
  });
  if (millis.count > 0) notes.push(millisecondNote(millis.count));
  return { format: "json", entries, ignoredFields: [...ignored], notes };
}

// The extension shape of spec 2.3, in its usual key order.
function exportEntry(cookie: Cookie): Record<string, unknown> {
  const session = cookie.expires < 0;
  const entry: Record<string, unknown> = { domain: cookie.domain };
  if (!session) entry.expirationDate = cookie.expires;
  Object.assign(entry, {
    hostOnly: !cookie.domain.startsWith("."),
    httpOnly: cookie.httpOnly,
    name: cookie.name,
    path: cookie.path,
    sameSite: SAME_SITE_OUT[cookie.sameSite],
    secure: cookie.secure,
    session,
    value: cookie.value,
  });
  if (cookie.partitionKey) {
    entry.partitionKey = {
      topLevelSite: cookie.partitionKey.topLevelSite,
      hasCrossSiteAncestor: cookie.partitionKey.hasCrossSiteAncestor,
    };
  }
  return entry;
}

export function formatJsonCookies(cookies: Cookie[]): string {
  return `${JSON.stringify(cookies.map(exportEntry), null, 2)}\n`;
}
