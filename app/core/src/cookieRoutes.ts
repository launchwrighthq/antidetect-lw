// The cookie file routes (cookie spec 2.8, 2.9, 2.11). Each route parses its
// input and calls the cookie service. The import body is the file bytes with a
// route body limit of 4 MiB; the rest of the API keeps the Fastify default.
// Every route sits behind the local Host check (D12). Export is POST only, so
// a link or an image tag cannot start it.

import type { FastifyInstance, FastifyReply } from "fastify";
import {
  COOKIE_FILE_MAX_BYTES,
  type CookieExportRequest,
  type CookieFileFormatOption,
  type CookieImportMode,
} from "@antidetect/contracts";
import { HttpError, isBodyTooLarge } from "./errors.ts";
import { localHostGuard } from "./localHost.ts";
import type { CookieService } from "./cookieService.ts";

const IMPORT_FORMATS: readonly CookieFileFormatOption[] = ["auto", "json", "netscape"];
const IMPORT_MODES: readonly CookieImportMode[] = ["merge", "replace"];
const EXPORT_FORMATS: readonly CookieExportRequest["format"][] = ["json", "netscape"];

export interface CookieRouteOptions {
  cookies: () => CookieService;
  corePort: () => number | undefined;
}

function invalid(message: string): HttpError {
  return new HttpError(400, message, { code: "invalid_cookie_request" });
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], name: string, fallback: T): T {
  if (value === undefined || value === "") return fallback;
  if (typeof value === "string" && (allowed as readonly string[]).includes(value)) return value as T;
  throw invalid(`${name} must be one of ${allowed.join(", ")}`);
}

function booleanQuery(value: unknown, name: string): boolean {
  if (value === undefined || value === "" || value === "false") return false;
  if (value === "true") return true;
  throw invalid(`${name} must be true or false`);
}

function bodyText(body: unknown): string {
  if (body === undefined || body === null) return "";
  if (Buffer.isBuffer(body)) return body.toString("utf8");
  if (typeof body === "string") return body;
  throw invalid("send the cookie file bytes as application/octet-stream");
}

function exportRequest(body: unknown): CookieExportRequest {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw invalid('the export body is not an object; send {"format": "json"} or {"format": "netscape"}');
  }
  const { format, domains } = body as { format?: unknown; domains?: unknown };
  if (typeof format !== "string" || !(EXPORT_FORMATS as readonly string[]).includes(format)) {
    throw invalid(`format must be one of ${EXPORT_FORMATS.join(", ")}`);
  }
  if (domains === undefined) return { format: format as CookieExportRequest["format"] };
  if (!Array.isArray(domains) || !domains.every((domain) => typeof domain === "string")) {
    throw invalid("domains must be an array of strings");
  }
  return { format: format as CookieExportRequest["format"], domains };
}

function sendNoStore(reply: FastifyReply): FastifyReply {
  return reply.header("cache-control", "no-store");
}

export function registerCookieRoutes(app: FastifyInstance, options: CookieRouteOptions): void {
  void app.register(async (scope) => {
    scope.addHook("onRequest", localHostGuard(options.corePort));
    scope.addContentTypeParser("application/octet-stream", { parseAs: "buffer" }, (_request, body, done) =>
      done(null, body),
    );
    // A throw here goes to the error handler of the root, which writes the body.
    scope.setErrorHandler((error) => {
      if (isBodyTooLarge(error)) {
        throw new HttpError(413, `the cookie file is over ${COOKIE_FILE_MAX_BYTES} bytes`, {
          code: "cookie_file_too_large",
        });
      }
      throw error;
    });

    scope.post("/api/profiles/:id/cookies/import", { bodyLimit: COOKIE_FILE_MAX_BYTES }, (request, reply) => {
      const query = request.query as Record<string, unknown>;
      const input = {
        text: bodyText(request.body),
        format: oneOf(query.format, IMPORT_FORMATS, "format", "auto"),
        mode: oneOf(query.mode, IMPORT_MODES, "mode", "merge"),
        dryRun: booleanQuery(query.dryRun, "dryRun"),
      };
      sendNoStore(reply);
      return options.cookies().importCookies(profileId(request.params), input);
    });

    scope.post("/api/profiles/:id/cookies/export", async (request, reply) => {
      const { file, fileName } = await options.cookies().exportDownload(profileId(request.params), exportRequest(request.body));
      const json = fileName.endsWith(".json");
      sendNoStore(reply)
        .header("content-type", json ? "application/json" : "text/plain; charset=utf-8")
        .header("content-disposition", `attachment; filename="${fileName}"`)
        .header("x-cookie-export-left-out", JSON.stringify(file.leftOut))
        .header("x-cookie-export-count", String(file.count));
      return reply.send(file.text);
    });

    scope.get("/api/profiles/:id/cookies", (request, reply) => {
      sendNoStore(reply);
      return options.cookies().state(profileId(request.params));
    });

    scope.delete("/api/profiles/:id/cookies/import/pending", async (request, reply) => {
      await options.cookies().cancelPending(profileId(request.params));
      reply.code(204).send();
    });
  });
}

function profileId(params: unknown): string {
  return (params as { id: string }).id;
}
