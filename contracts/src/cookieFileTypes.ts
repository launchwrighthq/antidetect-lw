// The shapes of the cookie file codec (cookie-import-export spec 2.2, 2.3).
// cookieFile.ts re-exports every name here.

import type { CookieExportLeftOut } from "./cookieApi.ts";
import type { CookieInput } from "./engineIpc.ts";

export type CookieFileFormat = "json" | "netscape";
export type CookieFileFormatOption = "auto" | CookieFileFormat;

// index is the JSON position (from 0) or the Netscape line number (from 1).
// An entry has a cookie, or a skip reason.
export interface ParsedCookieEntry {
  index: number;
  name: string;
  domain: string;
  path: string;
  cookie?: CookieInput;
  skip?: "invalid_entry" | "malformed_line";
}

export interface ParsedCookieFile {
  format: CookieFileFormat;
  entries: ParsedCookieEntry[];
  ignoredFields: string[];
  notes: string[];
}

export interface CookieExport {
  text: string;
  count: number;
  leftOut: CookieExportLeftOut;
}

export type CookieFileErrorCode = "invalid_cookie_file" | "too_many_cookies" | "cookie_file_too_large";

export class CookieFileError extends Error {
  readonly code: CookieFileErrorCode;
  readonly position?: string;

  constructor(code: CookieFileErrorCode, message: string, position?: string) {
    super(position === undefined ? message : `${message} (${position})`);
    this.name = "CookieFileError";
    this.code = code;
    if (position !== undefined) this.position = position;
  }
}

// 10^11 seconds is the year 5138, so a larger expiry is milliseconds.
export const MILLISECOND_EXPIRY_FLOOR = 1e11;

export function millisecondNote(count: number): string {
  return `${count} expiry ${count === 1 ? "value was" : "values were"} in milliseconds. The import divided ${count === 1 ? "it" : "them"} by 1000.`;
}
