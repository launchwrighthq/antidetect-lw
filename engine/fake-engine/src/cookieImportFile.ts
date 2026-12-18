// The startup cookie import of cookie-import-export spec 2.5. The core names
// a CookieImportHandoff file in --antidetect-cookie-import=<path>. The engine
// reads it and deletes it at once, also when the file does not parse.

import { readFileSync, rmSync } from "node:fs";
import type { CookieImportHandoff } from "@antidetect/contracts";

export const COOKIE_IMPORT_SWITCH = "--antidetect-cookie-import=";

export function cookieImportPathArg(argv: readonly string[]): string | undefined {
  const arg = argv.find((candidate) => candidate.startsWith(COOKIE_IMPORT_SWITCH));
  if (arg === undefined) return undefined;
  const path = arg.slice(COOKIE_IMPORT_SWITCH.length);
  if (path === "") throw new Error(`${COOKIE_IMPORT_SWITCH} needs a file path`);
  return path;
}

function validHandoff(value: unknown): value is CookieImportHandoff {
  if (typeof value !== "object" || value === null) return false;
  const { mode, cookies } = value as Record<string, unknown>;
  if (mode !== "merge" && mode !== "replace") return false;
  return (
    Array.isArray(cookies) &&
    cookies.every((cookie: unknown) => {
      const fields = cookie as Record<string, unknown> | null;
      return typeof fields === "object" && fields !== null && typeof fields.name === "string" && typeof fields.value === "string";
    })
  );
}

export function readCookieImportFile(path: string): CookieImportHandoff {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } finally {
    rmSync(path, { force: true });
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch (error) {
    throw new Error(`the cookie import file ${path} is not JSON: ${(error as Error).message}`, { cause: error });
  }
  if (!validHandoff(parsed)) throw new Error(`the cookie import file ${path} is not a CookieImportHandoff`);
  return parsed;
}
