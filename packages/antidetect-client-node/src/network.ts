// Request and Response over a CapturedRequest entry of the engine (browser-client spec 2.2, 2.3).

import type { BodyState, CaptureSource, CaptureState, CapturedRequest, HeaderList, RedirectHop, RequestBodyPart } from "./types/results.ts";
import { decodeBase64 } from "./values.ts";

export type BodySource = () => Promise<Buffer>;
export type HeaderPair = [name: string, value: string];

/** Lower-case names. Repeated names join with ", ", Set-Cookie lines with a newline. */
export function headerDict(entries: HeaderList | undefined): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const entry of entries ?? []) {
    const name = entry.name.toLowerCase();
    const held = Object.hasOwn(headers, name) ? headers[name] : undefined;
    headers[name] = held === undefined ? entry.value : `${held}${name === "set-cookie" ? "\n" : ", "}${entry.value}`;
  }
  return headers;
}

export function headerPairs(entries: HeaderList | undefined): HeaderPair[] | null {
  return entries === undefined ? null : entries.map((entry): HeaderPair => [entry.name, entry.value]);
}

export class Request {
  readonly entry: CapturedRequest;
  readonly requestId: string;
  readonly seq: number;
  readonly state: CaptureState;
  readonly method: string;
  readonly url: string;
  readonly resourceType: string;
  readonly source: CaptureSource;
  readonly frameId: string | null;
  readonly netError: string | null;
  readonly redirects: RedirectHop[];
  readonly headers: Record<string, string>;
  readonly rawHeaders: HeaderPair[] | null;
  readonly bodyParts: RequestBodyPart[] | null;
  readonly body: Buffer | null;
  readonly bodyTruncated: boolean;
  readonly #bodySource: BodySource | null;

  constructor(entry: CapturedRequest, bodySource: BodySource | null = null) {
    this.entry = entry;
    this.requestId = entry.requestId;
    this.seq = entry.seq;
    this.state = entry.state;
    this.method = entry.method;
    this.url = entry.url;
    this.resourceType = entry.resourceType;
    this.source = entry.source;
    this.frameId = entry.frameId ?? null;
    this.netError = entry.netError ?? null;
    this.redirects = entry.redirects ?? [];
    this.headers = headerDict(entry.requestHeaders);
    this.rawHeaders = headerPairs(entry.rawRequestHeaders);
    this.bodyParts = entry.requestBody ?? null;
    this.body = inlineBody(this.bodyParts);
    this.bodyTruncated = (this.bodyParts ?? []).some((part) => "truncated" in part && part.truncated);
    this.#bodySource = bodySource;
  }

  /** The response side, or null while no response head came. */
  get response(): Response | null {
    if (this.entry.status === undefined || this.entry.status === null) return null;
    if (this.#bodySource === null) throw new TypeError("this request carries no response body source");
    return new Response(this, this.#bodySource, this.entry.bodyState === "truncated");
  }

  postData(): string | null {
    return this.body === null ? null : this.body.toString("utf8");
  }

  postDataJson(): unknown {
    const text = this.postData();
    return text === null ? null : JSON.parse(text);
  }

  /** The fields of an application/x-www-form-urlencoded body. A repeated key keeps its last value. */
  postDataForm(): Record<string, string> {
    const text = this.postData();
    return text === null ? {} : Object.fromEntries(new URLSearchParams(text));
  }

  toString(): string {
    return `Request(${this.method} ${this.url} state=${this.state})`;
  }
}

export class Response {
  readonly request: Request;
  readonly url: string;
  readonly status: number | null;
  readonly statusText: string | null;
  readonly mimeType: string | null;
  readonly fromCache: boolean;
  readonly bodyState: BodyState;
  readonly netError: string | null;
  readonly headers: Record<string, string>;
  readonly rawHeaders: HeaderPair[] | null;
  readonly truncated: boolean;
  #body: Buffer | null;
  readonly #bodySource: BodySource | null;

  constructor(request: Request, body: Buffer | BodySource, truncated: boolean) {
    const entry = request.entry;
    this.request = request;
    this.url = entry.url;
    this.status = entry.status ?? null;
    this.statusText = entry.statusText ?? null;
    this.mimeType = entry.mimeType ?? null;
    this.fromCache = entry.fromCache ?? false;
    this.bodyState = entry.bodyState;
    this.netError = entry.netError ?? null;
    this.headers = headerDict(entry.responseHeaders);
    this.rawHeaders = headerPairs(entry.rawResponseHeaders);
    this.truncated = truncated;
    this.#body = Buffer.isBuffer(body) ? body : null;
    this.#bodySource = Buffer.isBuffer(body) ? null : body;
  }

  get ok(): boolean {
    return this.status !== null && this.status >= 200 && this.status < 300;
  }

  /** The decoded body, cut at the capture cap when truncated is true. */
  async body(): Promise<Buffer> {
    if (this.#body === null) this.#body = await this.#bodySource!();
    return this.#body;
  }

  async text(): Promise<string> {
    const body = await this.body();
    try {
      return new TextDecoder(charsetOf(this.headers["content-type"])).decode(body);
    } catch (error) {
      // A server can name a charset that TextDecoder lacks; the bytes stay in body().
      if (!(error instanceof RangeError)) throw error;
      return body.toString("utf8");
    }
  }

  async json(): Promise<unknown> {
    return JSON.parse(await this.text());
  }

  toString(): string {
    return `Response(${this.status} ${this.url})`;
  }
}

export function charsetOf(contentType: string | undefined): string {
  for (const parameter of (contentType ?? "").split(";").slice(1)) {
    const at = parameter.indexOf("=");
    if (at < 0 || parameter.slice(0, at).trim().toLowerCase() !== "charset") continue;
    const value = parameter.slice(at + 1).trim().replace(/^"(.*)"$/, "$1").toLowerCase();
    if (value) return value;
  }
  return "utf-8";
}

function inlineBody(parts: RequestBodyPart[] | null): Buffer | null {
  if (parts === null) return null;
  const data = parts.flatMap((part) => (part.type === "bytes" || part.type === "blob" ? [decodeBase64(part.dataBase64, "requestBody")] : []));
  return Buffer.concat(data);
}
