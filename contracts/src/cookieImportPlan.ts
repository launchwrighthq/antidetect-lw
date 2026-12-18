// The checks and the report of a cookie import, with no I/O
// (cookie-import-export spec 2.6, 2.7, D5, D6). The byte limits and the
// 400-day cap are the Chromium values; the engine still has the last word.

import { cookieCountryWarnings } from "./cookieCountry.ts";
import { CookieFileError, type CookieFileFormat, type ParsedCookieEntry, type ParsedCookieFile } from "./cookieFileTypes.ts";
import type { Cookie, CookieInput, SetCookieResult } from "./engineIpc.ts";

export { cookieCountryWarnings } from "./cookieCountry.ts";

export const COOKIE_FILE_MAX_BYTES = 4_194_304;
export const COOKIE_IMPORT_MAX_ENTRIES = 3_300;
export const COOKIE_WRITE_BATCH = 500;
export const COOKIE_MAX_EXPIRY_DAYS = 400;
const NAME_VALUE_MAX_BYTES = 4096;
const ATTRIBUTE_MAX_BYTES = 1024;

export type CookieImportMode = "merge" | "replace";
export type CookieReportStatus = "ready" | "written" | "refused" | "skipped" | "evicted";

// No entry holds a cookie value.
export interface CookieReportEntry {
  index: number;
  name: string;
  domain: string;
  path: string;
  status: CookieReportStatus;
  reason?: string;
}

export interface CookieImportWarning {
  code: "expiry_clamped" | "country_mismatch" | "no_exit_country" | "ignored_fields" | "note";
  message: string;
  count?: number;
  country?: string;
}

export interface CookieImportSummary {
  ready: number;
  written: number;
  refused: number;
  skipped: number;
  evicted: number;
  warnings: CookieImportWarning[];
}

export interface CookieImportReport {
  state: "preview" | "written" | "pending" | "applied";
  format: CookieFileFormat;
  mode: CookieImportMode;
  entries: CookieReportEntry[];
  summary: CookieImportSummary;
}

export interface CookieImportPlan {
  report: CookieImportReport;
  accepted: { index: number; cookie: CookieInput }[];
}

const encoder = new TextEncoder();

function bytes(text: string): number {
  return encoder.encode(text).length;
}

// Throws cookie_file_too_large for a body over COOKIE_FILE_MAX_BYTES.
export function assertCookieFileSize(byteLength: number): void {
  if (byteLength > COOKIE_FILE_MAX_BYTES) {
    throw new CookieFileError("cookie_file_too_large", `the cookie file has ${byteLength} bytes, above the limit of ${COOKIE_FILE_MAX_BYTES}`);
  }
}

// The store key of Chromium: name, domain, path and partition.
export function cookieStoreKey(cookie: CookieInput | Cookie): string {
  const partition = cookie.partitionKey ? `${cookie.partitionKey.topLevelSite}^${cookie.partitionKey.hasCrossSiteAncestor}` : "";
  return `${cookie.name}|${(cookie.domain ?? "").toLowerCase()}|${cookie.path ?? "/"}|${partition}`;
}

function entryCheck(cookie: CookieInput, nowSeconds: number): string | undefined {
  const expires = cookie.expires ?? -1;
  if (expires >= 0 && expires <= nowSeconds) return "expired";
  if (bytes(cookie.name) + bytes(cookie.value) > NAME_VALUE_MAX_BYTES) return "too_large";
  if (bytes(cookie.domain ?? "") > ATTRIBUTE_MAX_BYTES || bytes(cookie.path ?? "") > ATTRIBUTE_MAX_BYTES) return "too_large";
  return undefined;
}

function reportEntry(entry: ParsedCookieEntry, reason: string | undefined): CookieReportEntry {
  const base = { index: entry.index, name: entry.name, domain: entry.domain, path: entry.path };
  return reason === undefined ? { ...base, status: "ready" } : { ...base, status: "skipped", reason };
}

function summarize(entries: CookieReportEntry[], warnings: CookieImportWarning[]): CookieImportSummary {
  const summary: CookieImportSummary = { ready: 0, written: 0, refused: 0, skipped: 0, evicted: 0, warnings };
  for (const entry of entries) summary[entry.status] += 1;
  return summary;
}

function fileWarnings(file: ParsedCookieFile): CookieImportWarning[] {
  const warnings: CookieImportWarning[] = [];
  if (file.ignoredFields.length > 0) {
    warnings.push({ code: "ignored_fields", message: `The import ignored the fields ${file.ignoredFields.join(", ")}.`, count: file.ignoredFields.length });
  }
  for (const note of file.notes) warnings.push({ code: "note", message: note });
  return warnings;
}

function clampWarning(accepted: CookieImportPlan["accepted"], nowSeconds: number): CookieImportWarning[] {
  const limit = nowSeconds + COOKIE_MAX_EXPIRY_DAYS * 86_400;
  const count = accepted.filter(({ cookie }) => (cookie.expires ?? -1) > limit).length;
  if (count === 0) return [];
  const subject = count === 1 ? "1 cookie expires" : `${count} cookies expire`;
  return [{ code: "expiry_clamped", message: `${subject} more than ${COOKIE_MAX_EXPIRY_DAYS} days ahead. Chromium cuts the expiry to ${COOKIE_MAX_EXPIRY_DAYS} days.`, count }];
}

export function planCookieImport(
  file: ParsedCookieFile,
  options: { nowSeconds: number; mode: CookieImportMode; exitCountry: string | null },
): CookieImportPlan {
  if (file.entries.length > COOKIE_IMPORT_MAX_ENTRIES) {
    throw new CookieFileError("too_many_cookies", `the file has ${file.entries.length} cookies, above the limit of ${COOKIE_IMPORT_MAX_ENTRIES}`);
  }
  const reasons = file.entries.map((entry) => (entry.cookie ? entryCheck(entry.cookie, options.nowSeconds) : entry.skip));
  const lastByKey = new Map<string, number>();
  file.entries.forEach((entry, position) => {
    if (entry.cookie && reasons[position] === undefined) lastByKey.set(cookieStoreKey(entry.cookie), position);
  });
  const accepted: CookieImportPlan["accepted"] = [];
  file.entries.forEach((entry, position) => {
    if (!entry.cookie || reasons[position] !== undefined) return;
    if (lastByKey.get(cookieStoreKey(entry.cookie)) !== position) reasons[position] = "duplicate";
    else accepted.push({ index: entry.index, cookie: entry.cookie });
  });
  const entries = file.entries.map((entry, position) => reportEntry(entry, reasons[position]));
  const domains = accepted.map(({ cookie }) => cookie.domain ?? "");
  const warnings = [
    ...clampWarning(accepted, options.nowSeconds),
    ...cookieCountryWarnings(domains, options.exitCountry),
    ...fileWarnings(file),
  ];
  return { report: { state: "preview", format: file.format, mode: options.mode, entries, summary: summarize(entries, warnings) }, accepted };
}

// results[i] answers accepted[i]. An accepted cookie with no result stays
// ready: the profile stopped before the engine wrote it.
export function writtenReport(
  preview: CookieImportReport,
  accepted: CookieImportPlan["accepted"],
  results: SetCookieResult[],
  jar: Cookie[],
  state: "written" | "applied",
): CookieImportReport {
  if (results.length > accepted.length) {
    throw new Error(`the engine answered ${results.length} cookie results for ${accepted.length} cookies`);
  }
  const inJar = new Set(jar.map(cookieStoreKey));
  const outcome = new Map<number, Pick<CookieReportEntry, "status" | "reason">>();
  results.forEach((result, position) => {
    const item = accepted[position];
    if (item === undefined) return;
    if (!result.ok) outcome.set(item.index, { status: "refused", reason: result.reason ?? "refused" });
    else outcome.set(item.index, { status: inJar.has(cookieStoreKey(item.cookie)) ? "written" : "evicted" });
  });
  const entries = preview.entries.map((entry) => {
    const found = outcome.get(entry.index);
    if (found === undefined) return { ...entry };
    const { reason: _dropped, ...rest } = entry;
    return found.reason === undefined ? { ...rest, status: found.status } : { ...rest, ...found };
  });
  return { ...preview, state, entries, summary: summarize(entries, preview.summary.warnings) };
}
