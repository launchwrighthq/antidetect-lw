// The cookies file step of a CSV create row (bulk-actions spec 2.9, 2.12, D16),
// served by the cookie file service of cookie spec 2.5 to 2.7. The new profile
// is stopped, so the import queues for its first launch. A file that gives no
// cookie to import fails the row, so the user fixes the file and imports again.
// Each failure is an HttpError, so the batch item shows its code and message.

import { readFile, stat } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { COOKIE_FILE_MAX_BYTES } from "@antidetect/contracts";
import type { CookieImportPort } from "./batchPlan.ts";
import type { CookieService } from "./cookieService.ts";
import { HttpError } from "./errors.ts";

async function readCookiesFile(path: string): Promise<string> {
  if (!isAbsolute(path)) {
    throw new HttpError(422, `the cookies file ${path} is not an absolute path`, { code: "cookies_file_not_absolute" });
  }
  try {
    const size = (await stat(path)).size;
    if (size > COOKIE_FILE_MAX_BYTES) {
      throw new HttpError(413, `the cookies file ${path} has ${size} bytes, above the limit of ${COOKIE_FILE_MAX_BYTES}`, {
        code: "cookie_file_too_large",
      });
    }
    return await readFile(path, "utf8");
  } catch (error) {
    if (error instanceof HttpError) throw error;
    const reason = (error as NodeJS.ErrnoException).code ?? (error instanceof Error ? error.message : String(error));
    throw new HttpError(422, `the cookies file ${path} cannot be read: ${reason}`, { code: "cookies_file_unreadable", cause: error });
  }
}

export function cookieImportPort(cookies: Pick<CookieService, "importCookies">): CookieImportPort {
  return {
    async importCookiesFile(profileId, path) {
      const text = await readCookiesFile(path);
      const report = await cookies.importCookies(profileId, { text, format: "auto", mode: "merge", dryRun: false });
      if (report.summary.ready === 0) {
        throw new HttpError(422, `the cookies file ${path} gives no cookie to import: ${report.summary.skipped} skipped`, {
          code: "no_cookies_to_import",
        });
      }
    },
  };
}
