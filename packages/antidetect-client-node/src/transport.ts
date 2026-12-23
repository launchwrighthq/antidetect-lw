// JSON over HTTP to the core daemon with the global fetch, with every failure turned into an
// AntidetectError.

import { AntidetectError, DaemonUnreachable, errorFor } from "./errors.ts";
import { isRecord } from "./values.ts";

// The profile routes answer { message } only. The tool route adds a code.
export const CODE_BY_STATUS: Readonly<Record<number, string>> = {
  400: "invalid_argument",
  404: "not_found",
  408: "timeout",
  409: "conflict",
  422: "unprocessable",
  500: "internal",
};

// The undici timeouts behind fetch: 300 s for the answer head and between body chunks.
const FETCH_TIMEOUT_CODES = new Set(["UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT"]);
const TEXT_LIMIT = 500;

export interface RawRequest {
  body?: unknown;
  content?: Uint8Array;
  /** A multipart body. fetch sends the entries in order and streams a file Blob. */
  form?: FormData;
  headers?: Record<string, string>;
  timeoutMs?: number;
}

/** A successful answer as bytes, with its case-insensitive headers. */
export class RawResponse {
  constructor(
    readonly method: string,
    readonly path: string,
    readonly status: number,
    readonly headers: Headers,
    readonly content: Buffer,
  ) {}

  json(): unknown {
    try {
      return JSON.parse(this.content.toString("utf8"));
    } catch (error) {
      const message = `${this.method} ${this.path} answered ${this.status} with a body that is not JSON`;
      throw new AntidetectError("bad_response", message, this.status, { cause: error });
    }
  }
}

export class Transport {
  readonly baseUrl: string;
  readonly timeoutMs: number;

  constructor(baseUrl: string, timeoutMs: number) {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
    this.timeoutMs = timeoutMs;
  }

  /** Send body as JSON, or no body when it is undefined, and return the JSON answer or null. */
  async request(method: string, path: string, body?: unknown, timeoutMs?: number): Promise<unknown> {
    const raw = await this.requestRaw(method, path, { body, timeoutMs });
    return raw.content.length > 0 ? raw.json() : null;
  }

  /** Send a JSON body, raw bytes or a multipart body, and return the answer bytes and headers. */
  async requestRaw(method: string, path: string, request: RawRequest = {}): Promise<RawResponse> {
    const headers: Record<string, string> = { ...request.headers };
    let body: string | Uint8Array | FormData | undefined;
    if (request.body !== undefined) {
      body = JSON.stringify(request.body);
      headers["content-type"] = "application/json";
    } else if (request.content !== undefined) {
      body = request.content;
    } else if (request.form !== undefined) {
      body = request.form;
    }
    const signal = AbortSignal.timeout(request.timeoutMs ?? this.timeoutMs);
    let response: Response;
    let content: Buffer;
    try {
      response = await fetch(`${this.baseUrl}${path}`, { method, headers, body, signal });
      content = Buffer.from(await response.arrayBuffer());
    } catch (error) {
      throw this.failure(method, path, error);
    }
    if (response.status >= 400) throw errorFrom(response.status, content);
    return new RawResponse(method, path, response.status, response.headers, content);
  }

  /** Stream the answer body of GET path to write, chunk by chunk, and return the byte count. */
  async download(path: string, write: (chunk: Uint8Array) => Promise<unknown>, timeoutMs?: number): Promise<number> {
    const signal = AbortSignal.timeout(timeoutMs ?? this.timeoutMs);
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}${path}`, { signal });
      if (response.status >= 400) throw errorFrom(response.status, Buffer.from(await response.arrayBuffer()));
    } catch (error) {
      if (error instanceof AntidetectError) throw error;
      throw this.failure("GET", path, error);
    }
    if (response.body === null) throw new AntidetectError("bad_response", `GET ${path} answered ${response.status} with no body`, response.status);
    const reader = response.body.getReader();
    let written = 0;
    for (;;) {
      const next = await reader.read().catch((error: unknown) => {
        throw this.failure("GET", path, error);
      });
      if (next.done) return written;
      await write(next.value);
      written += next.value.length;
    }
  }

  private failure(method: string, path: string, error: unknown): AntidetectError {
    const detail = describe(error);
    if (isTimeout(error)) return errorFor("timeout", `${method} ${path}: no answer in time: ${detail}`, null, { cause: error });
    return new DaemonUnreachable("daemon_unreachable", `no daemon answers at ${this.baseUrl}: ${detail}`, null, { cause: error });
  }
}

export function errorFrom(status: number, content: Buffer): AntidetectError {
  const text = content.toString("utf8").slice(0, TEXT_LIMIT);
  const fallbackCode = CODE_BY_STATUS[status] ?? `http_${status}`;
  let body: unknown;
  try {
    body = JSON.parse(content.toString("utf8"));
  } catch {
    body = undefined;
  }
  if (!isRecord(body)) return errorFor(fallbackCode, text, status);
  const code = typeof body.code === "string" && body.code !== "" ? body.code : fallbackCode;
  return errorFor(code, typeof body.message === "string" ? body.message : text, status);
}

function isTimeout(error: unknown): boolean {
  if (error instanceof Error && error.name === "TimeoutError") return true;
  return FETCH_TIMEOUT_CODES.has(causeCode(error) ?? "");
}

function causeCode(error: unknown): string | undefined {
  const cause = error instanceof Error ? error.cause : undefined;
  return isRecord(cause) && typeof cause.code === "string" ? cause.code : undefined;
}

function describe(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const cause = error.cause instanceof Error ? error.cause.message : undefined;
  return cause === undefined ? error.message : `${error.message}: ${cause}`;
}
