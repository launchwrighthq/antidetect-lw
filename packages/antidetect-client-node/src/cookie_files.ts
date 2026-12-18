// Cookie file import and export over the core cookie routes (cookie-import-export spec 2.11). The
// client sends the file bytes as they are, so the core parser and its report stay the only ones.
// The export file holds sign-in sessions, so it is written with mode 0600 from the start.

import { open, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { AntidetectError } from "./errors.ts";
import type { Transport } from "./transport.ts";
import type { CookieExportLeftOut, CookieFileFormat, CookieFileFormatOption, CookieImportMode, CookieImportReport } from "./types/results.ts";
import { isRecord } from "./values.ts";

export const IMPORT_FORMATS: readonly CookieFileFormatOption[] = ["auto", "json", "netscape"];
export const EXPORT_FORMATS: readonly CookieFileFormat[] = ["json", "netscape"];
export const IMPORT_MODES: readonly CookieImportMode[] = ["merge", "replace"];
const LEFT_OUT_HEADER = "X-Cookie-Export-Left-Out";
const COUNT_HEADER = "X-Cookie-Export-Count";
const PRIVATE_FILE_MODE = 0o600;

export type CookiePath = string | URL;

export interface ImportCookiesOptions {
  format?: CookieFileFormatOption;
  mode?: CookieImportMode;
  dryRun?: boolean;
}

export interface ExportCookiesOptions {
  format?: CookieFileFormat;
  domains?: readonly string[];
}

export interface CookieExportSummary {
  count: number;
  leftOut: CookieExportLeftOut;
}

export interface CookieExportResult extends CookieExportSummary {
  path: string;
}

export async function importCookies(transport: Transport, profilePath: string, path: CookiePath, options: ImportCookiesOptions): Promise<CookieImportReport> {
  const format = checkChoice("format", options.format ?? "auto", IMPORT_FORMATS);
  const mode = checkChoice("mode", options.mode ?? "merge", IMPORT_MODES);
  const content = await readFile(path);
  const query = new URLSearchParams({ format, mode, dryRun: options.dryRun ? "true" : "false" });
  const raw = await transport.requestRaw("POST", `${profilePath}/cookies/import?${query}`, {
    content,
    headers: { "content-type": "application/octet-stream" },
  });
  const report = raw.json();
  if (!isRecord(report)) throw new AntidetectError("bad_response", `the import report is ${JSON.stringify(report).slice(0, 200)}`, raw.status);
  return report as unknown as CookieImportReport;
}

export async function exportCookies(transport: Transport, profilePath: string, path: CookiePath, options: ExportCookiesOptions): Promise<CookieExportResult> {
  const format = checkChoice("format", options.format ?? "json", EXPORT_FORMATS);
  const body = options.domains === undefined ? { format } : { format, domains: [...options.domains] };
  const raw = await transport.requestRaw("POST", `${profilePath}/cookies/export`, { body });
  const summary = exportSummary(raw.headers);
  await writePrivateFile(path, raw.content);
  return { path: path instanceof URL ? fileURLToPath(path) : path, ...summary };
}

/** count and leftOut from the export headers. A missing or bad header throws bad_response. */
export function exportSummary(headers: Headers): CookieExportSummary {
  const countText = headers.get(COUNT_HEADER);
  const leftOutText = headers.get(LEFT_OUT_HEADER);
  if (countText === null || leftOutText === null) {
    throw new AntidetectError("bad_response", `the export answer lacks ${COUNT_HEADER} or ${LEFT_OUT_HEADER}`);
  }
  if (!/^\s*[+-]?\d+\s*$/.test(countText)) throw new AntidetectError("bad_response", `${COUNT_HEADER} is not a count: ${countText}`);
  let leftOut: unknown;
  try {
    leftOut = JSON.parse(leftOutText);
  } catch (error) {
    throw new AntidetectError("bad_response", `${LEFT_OUT_HEADER} is not JSON: ${String(error)}`, null, { cause: error });
  }
  if (!isRecord(leftOut)) throw new AntidetectError("bad_response", `${LEFT_OUT_HEADER} is ${leftOutText.slice(0, 200)}`);
  return { count: Number.parseInt(countText, 10), leftOut: leftOut as unknown as CookieExportLeftOut };
}

/**
 * Write data to path with mode 0600 on Linux and macOS. An existing file loses its wider mode
 * before the first byte goes in. Windows has no such mode, and the user folder applies.
 */
export async function writePrivateFile(path: CookiePath, data: Uint8Array): Promise<void> {
  const handle = await open(path, "w", PRIVATE_FILE_MODE);
  try {
    if (process.platform !== "win32") await handle.chmod(PRIVATE_FILE_MODE);
    await handle.writeFile(data);
  } finally {
    await handle.close();
  }
}

export function checkChoice<T extends string>(name: string, value: T, allowed: readonly T[]): T {
  if (!allowed.includes(value)) throw new TypeError(`${name} must be one of ${allowed.join(", ")}, not ${JSON.stringify(value)}`);
  return value;
}
