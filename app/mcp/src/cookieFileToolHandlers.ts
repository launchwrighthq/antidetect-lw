// import_cookies and export_cookies (cookie-import-export spec 2.11, D10). Both
// call the core cookie service, so the MCP tools and the HTTP routes share one
// parser and one report. The dispatcher resolves the profile and runs the call
// on the profile lane.

import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type {
  CookieExport,
  CookieExportRequest,
  CookieFileFormatOption,
  CookieImportMode,
  CookieImportReport,
} from "@antidetect/contracts";
import { compact, optionalBoolean, optionalEnum, optionalStringArray, requireString, type ToolArgs } from "./toolArgs.ts";
import { jsonResult, ToolArgumentError } from "./toolResults.ts";

export interface CookieImportInput {
  text: string;
  format: CookieFileFormatOption;
  mode: CookieImportMode;
  dryRun: boolean;
}

// The core implements this with its cookie service; the MCP package never parses a cookie file.
export interface CookieFileService {
  importCookies(profileId: string, input: CookieImportInput): Promise<CookieImportReport>;
  exportCookies(profileId: string, input: CookieExportRequest): Promise<CookieExport>;
}

export type CookieFileToolHandler = (service: CookieFileService, profileId: string, args: ToolArgs) => Promise<CallToolResult>;

const IMPORT_FORMATS: readonly CookieFileFormatOption[] = ["auto", "json", "netscape"];
const EXPORT_FORMATS: readonly CookieExportRequest["format"][] = ["json", "netscape"];
const IMPORT_MODES: readonly CookieImportMode[] = ["merge", "replace"];

function importInput(args: ToolArgs): CookieImportInput {
  return {
    text: requireString(args, "text"),
    format: optionalEnum(args, "format", IMPORT_FORMATS) ?? "auto",
    mode: optionalEnum(args, "mode", IMPORT_MODES) ?? "merge",
    dryRun: optionalBoolean(args, "dryRun") ?? false,
  };
}

function exportRequest(args: ToolArgs): CookieExportRequest {
  const format = optionalEnum(args, "format", EXPORT_FORMATS);
  if (format === undefined) throw new ToolArgumentError(`format must be one of ${EXPORT_FORMATS.join(", ")}`);
  return compact({ format, domains: optionalStringArray(args, "domains") }) as CookieExportRequest;
}

export const cookieFileToolHandlers: Readonly<Record<string, CookieFileToolHandler>> = {
  import_cookies: async (service, profileId, args) => jsonResult(await service.importCookies(profileId, importInput(args))),
  export_cookies: async (service, profileId, args) => {
    const exported = await service.exportCookies(profileId, exportRequest(args));
    return jsonResult({ text: exported.text, count: exported.count, leftOut: exported.leftOut });
  },
};
