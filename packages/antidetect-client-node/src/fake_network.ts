// Scripted exchanges and the capture and response wait tools of a fake page (browser-client spec
// 2.2, 2.3). Each addResponse call adds one finished exchange. A capture lists every exchange that
// its URL filter matches. A response wait takes the first exchange it matches that no wait took
// before. A wait with no outcome call expireMs after the arm expires, as in the engine.

import type { ToolArgs } from "./driver.ts";
import { AntidetectError, TimeoutError } from "./errors.ts";
import type { Handler } from "./fake_answers.ts";
import type { HeaderPair } from "./network.ts";
import type { CapturedBody, CapturedRequest, HeaderList, ResponseWaitOutcome } from "./types/results.ts";
import { globMatches } from "./url_glob.ts";

const EXPIRE_MS_DEFAULT = 120000;
const EXPIRE_MS_MAX = 600000;
const CURSOR_PAGE = 500;
const MAX_BODY_BYTES = 1024 * 1024;

export type Headers = Record<string, string> | readonly HeaderPair[];
/** A body as bytes or text. An object or an array is sent as JSON. */
export type BodyInput = Uint8Array | string | object;

export interface ExchangeFields {
  url: string;
  method?: string;
  status?: number;
  body?: Buffer;
  headers?: HeaderPair[];
  requestHeaders?: HeaderPair[];
  requestBody?: Buffer | null;
  rawRequestHeaders?: HeaderPair[] | null;
  rawResponseHeaders?: HeaderPair[] | null;
  frameId?: string | null;
  resourceType?: string;
  netError?: string | null;
}

export class FakeExchange {
  url: string;
  method: string;
  status: number;
  body: Buffer;
  headers: HeaderPair[];
  requestHeaders: HeaderPair[];
  requestBody: Buffer | null;
  rawRequestHeaders: HeaderPair[] | null;
  rawResponseHeaders: HeaderPair[] | null;
  frameId: string | null;
  resourceType: string;
  netError: string | null;

  constructor(fields: ExchangeFields) {
    this.url = fields.url;
    this.method = fields.method ?? "GET";
    this.status = fields.status ?? 200;
    this.body = fields.body ?? Buffer.alloc(0);
    this.headers = fields.headers ?? [];
    this.requestHeaders = fields.requestHeaders ?? [];
    this.requestBody = fields.requestBody ?? null;
    this.rawRequestHeaders = fields.rawRequestHeaders ?? null;
    this.rawResponseHeaders = fields.rawResponseHeaders ?? null;
    this.frameId = fields.frameId === undefined ? "f1" : fields.frameId;
    this.resourceType = fields.resourceType ?? "fetch";
    this.netError = fields.netError ?? null;
  }

  entry(requestId: string, seq: number): CapturedRequest {
    const entry: CapturedRequest = {
      requestId,
      seq,
      state: this.netError ? "failed" : "complete",
      method: this.method,
      url: this.url,
      redirects: [],
      resourceType: this.resourceType,
      source: "document",
      requestHeaders: headerList(this.requestHeaders),
      bodyState: this.body.length > 0 ? "complete" : "none",
      bodySize: this.body.length,
      startedAt: 0,
    };
    if (this.frameId !== null) entry.frameId = this.frameId;
    if (this.netError) {
      entry.netError = this.netError;
    } else {
      entry.status = this.status;
      entry.responseHeaders = headerList(this.headers);
    }
    if (this.rawRequestHeaders !== null) entry.rawRequestHeaders = headerList(this.rawRequestHeaders);
    if (this.rawResponseHeaders !== null) entry.rawResponseHeaders = headerList(this.rawResponseHeaders);
    if (this.requestBody !== null) {
      entry.requestBody = [{ type: "bytes", size: this.requestBody.length, truncated: false, dataBase64: this.requestBody.toString("base64") }];
    }
    return entry;
  }
}

interface ArmedWait {
  args: ToolArgs;
  expiresAt: number;
}

export class FakeNetwork {
  readonly exchanges: FakeExchange[] = [];
  #captureUrls: string[] | null = null;
  #captureStarted = false;
  #capturing = false;
  readonly #taken = new Set<number>();
  readonly #waits = new Map<string, ArmedWait>();
  #armed = 0;

  tools(): Record<string, Handler> {
    return {
      start_network_capture: (args) => this.#start(args),
      stop_network_capture: () => this.#stop(),
      read_captured_requests: (args) => this.#read(args),
      read_response_body: (args) => this.#body(args),
      arm_response_wait: (args) => this.#arm(args),
      response_wait_outcome: (args) => this.#outcome(args),
    };
  }

  #start(args: ToolArgs): { startedAt: number } {
    this.#captureUrls = Array.isArray(args.urls) ? args.urls.map(String) : null;
    this.#captureStarted = true;
    this.#capturing = true;
    return { startedAt: Date.now() };
  }

  #requireCapture(): void {
    if (!this.#captureStarted) throw new AntidetectError("capture_not_started", "no capture ran in this session", 422);
  }

  #stop(): { ok: true } {
    this.#requireCapture();
    this.#capturing = false;
    return { ok: true };
  }

  #captured(): Array<[number, FakeExchange]> {
    const urls = this.#captureUrls;
    return this.exchanges.flatMap((exchange, index): Array<[number, FakeExchange]> =>
      urls === null || matchesAny(urls, exchange.url) ? [[index, exchange]] : [],
    );
  }

  #read(args: ToolArgs): Record<string, unknown> {
    this.#requireCapture();
    const since = Number(args.since ?? 0);
    const urls = Array.isArray(args.urls) ? args.urls.map(String) : null;
    const entries = this.#captured()
      .filter(([index, exchange]) => index + 1 > since && (urls === null || matchesAny(urls, exchange.url)))
      .map(([index, exchange]) => exchange.entry(`r${index + 1}`, index + 1))
      .slice(0, Number(args.limit ?? CURSOR_PAGE));
    return { requests: entries, cursor: entries.at(-1)?.seq ?? since, truncated: false, capturing: this.#capturing };
  }

  #body(args: ToolArgs): CapturedBody {
    this.#requireCapture();
    const requestId = String(args.requestId);
    const found = this.#captured().find(([index]) => `r${index + 1}` === requestId);
    if (found === undefined) throw new AntidetectError("no_such_request", `no request ${requestId}`, 422);
    const body = found[1].body;
    const offset = Number(args.offset ?? 0);
    const chunk = body.subarray(offset, offset + Number(args.length ?? body.length));
    return {
      requestId,
      bodyState: "complete",
      offset,
      size: chunk.length,
      totalSize: body.length,
      dataBase64: chunk.toString("base64"),
      eof: offset + chunk.length >= body.length,
    };
  }

  #arm(args: ToolArgs): { waitId: string } {
    const expireMs = args.expireMs ?? EXPIRE_MS_DEFAULT;
    if (!Number.isInteger(expireMs) || (expireMs as number) < 1 || (expireMs as number) > EXPIRE_MS_MAX) {
      throw new AntidetectError("invalid_argument", `expireMs must be 1 to ${EXPIRE_MS_MAX}, got ${JSON.stringify(expireMs)}`, 400);
    }
    this.#armed += 1;
    const waitId = `w${this.#armed}`;
    this.#waits.set(waitId, { args, expiresAt: performance.now() + (expireMs as number) });
    return { waitId };
  }

  #outcome(args: ToolArgs): ResponseWaitOutcome {
    const waitId = String(args.waitId);
    const wait = this.#waits.get(waitId);
    this.#waits.delete(waitId);
    if (wait === undefined) throw new AntidetectError("no_such_wait", `no armed wait ${waitId}`, 422);
    if (performance.now() >= wait.expiresAt) throw new AntidetectError("no_such_wait", `the wait ${waitId} expired`, 422);
    const index = this.exchanges.findIndex((exchange, at) => !this.#taken.has(at) && waitMatches(wait.args, exchange));
    const exchange = this.exchanges[index];
    if (exchange === undefined) {
      throw new TimeoutError("timeout", `no response to ${String(wait.args.url)} within ${String(args.timeoutMs)} ms`, 408);
    }
    this.#taken.add(index);
    const body = exchange.body.subarray(0, Number(wait.args.maxBodyBytes ?? MAX_BODY_BYTES));
    return {
      request: exchange.entry(`r${index + 1}`, index + 1),
      body: { dataBase64: body.toString("base64"), size: body.length, truncated: body.length < exchange.body.length },
    };
  }
}

/** The bytes of a scripted body. An object or an array becomes JSON text. */
export function bodyBytes(body: BodyInput): Buffer {
  if (body instanceof Uint8Array) return Buffer.from(body);
  return Buffer.from(typeof body === "string" ? body : JSON.stringify(body));
}

export function headerPairs(headers: Headers | undefined): HeaderPair[] {
  if (headers === undefined) return [];
  return Array.isArray(headers) ? headers.map(([name, value]): HeaderPair => [name, value]) : Object.entries(headers);
}

function waitMatches(wait: ToolArgs, exchange: FakeExchange): boolean {
  if (!globMatches(String(wait.url), exchange.url)) return false;
  if (typeof wait.method === "string" && wait.method.toUpperCase() !== exchange.method.toUpperCase()) return false;
  // A failed request has no status, so only a wait with no status filter takes it.
  if (wait.status === undefined || wait.status === null) return true;
  return exchange.netError === null && wait.status === exchange.status;
}

function matchesAny(globs: readonly string[], url: string): boolean {
  return globs.some((glob) => globMatches(glob, url));
}

function headerList(pairs: readonly HeaderPair[]): HeaderList {
  return pairs.map(([name, value]) => ({ name, value }));
}
