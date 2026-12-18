// The capture log of browser-client spec 2.2: filters, the ring of entries,
// the held bodies and the session body budget. The oldest body goes first
// when the budget runs out, and its entry keeps bodyState "evicted".

import {
  CAPTURE_LIMITS,
  type CapturedBody,
  type CapturedRequest,
  type NetworkCaptureParams,
  type ReadCapturedRequestsParams,
  type ReadCapturedRequestsResult,
  type ReadResponseBodyParams,
  type RequestBodyPart,
} from "@antidetect/contracts";
import { EngineRpcError } from "./errors.ts";
import type { TrafficObserver } from "./pageTraffic.ts";
import { SeqRing } from "./seqRing.ts";
import type { Exchange } from "./traffic.ts";
import { anyGlobMatches } from "./urlGlob.ts";

interface CaptureOptions {
  urls?: string[];
  resourceTypes?: string[];
  sources?: string[];
  captureRequestBodies: boolean;
  captureResponseBodies: boolean;
  maxRequestBodyBytes: number;
  maxResponseBodyBytes: number;
  maxTotalBodyBytes: number;
  rawHeaders: boolean;
}

function clamp(value: number | undefined, fallback: number, max: number): number {
  return Math.min(Math.max(value ?? fallback, 0), max);
}

function resolveOptions(params: NetworkCaptureParams): CaptureOptions {
  const options: CaptureOptions = {
    captureRequestBodies: params.captureRequestBodies ?? true,
    captureResponseBodies: params.captureResponseBodies ?? true,
    maxRequestBodyBytes: clamp(params.maxRequestBodyBytes, CAPTURE_LIMITS.requestBodyBytesDefault, CAPTURE_LIMITS.requestBodyBytesMax),
    maxResponseBodyBytes: clamp(params.maxResponseBodyBytes, CAPTURE_LIMITS.responseBodyBytesDefault, CAPTURE_LIMITS.responseBodyBytesMax),
    maxTotalBodyBytes: clamp(params.maxTotalBodyBytes, CAPTURE_LIMITS.sessionBodyBytesDefault, CAPTURE_LIMITS.sessionBodyBytesMax),
    rawHeaders: params.rawHeaders ?? true,
  };
  if (params.urls !== undefined) options.urls = params.urls;
  if (params.resourceTypes !== undefined) options.resourceTypes = params.resourceTypes;
  if (params.sources !== undefined) options.sources = params.sources;
  return options;
}

export function requestBodyParts(body: Buffer | undefined, cap: number): RequestBodyPart[] | undefined {
  if (body === undefined) return undefined;
  const kept = body.subarray(0, cap);
  return [{ type: "bytes", size: body.length, truncated: kept.length < body.length, dataBase64: kept.toString("base64") }];
}

// The CapturedRequest view of an exchange, without its body fields.
export function capturedView(exchange: Exchange, seq: number, rawHeaders: boolean, requestBodyCap: number | null): CapturedRequest {
  const view: CapturedRequest = {
    requestId: exchange.requestId,
    seq,
    state: exchange.state,
    method: exchange.method,
    url: exchange.url,
    redirects: exchange.redirects,
    resourceType: exchange.resourceType,
    source: exchange.source,
    requestHeaders: exchange.requestHeaders,
    bodyState: "none",
    bodySize: 0,
    startedAt: exchange.startedAt,
  };
  const optional: Partial<CapturedRequest> = {
    frameId: exchange.frameId,
    navigationId: exchange.navigationId,
    requestBody: requestBodyCap === null ? undefined : requestBodyParts(exchange.requestBody, requestBodyCap),
    rawRequestHeaders: rawHeaders ? exchange.rawRequestHeaders : undefined,
    status: exchange.status,
    statusText: exchange.statusText,
    mimeType: exchange.mimeType,
    responseHeaders: exchange.responseHeaders,
    rawResponseHeaders: rawHeaders ? exchange.rawResponseHeaders : undefined,
    fromCache: exchange.status === undefined ? undefined : false,
    netError: exchange.netError,
    respondedAt: exchange.respondedAt,
    endedAt: exchange.endedAt,
  };
  for (const [key, value] of Object.entries(optional)) {
    if (value !== undefined) Object.assign(view, { [key]: value });
  }
  return view;
}

export class NetworkCapture implements TrafficObserver {
  private state: "never" | "running" | "stopped" = "never";
  private options = resolveOptions({});
  private seq = 0;
  private readonly bodies = new Map<string, Buffer>();
  private heldBytes = 0;
  private readonly ring = new SeqRing<CapturedRequest>(CAPTURE_LIMITS.ringEntries, (entry) => this.dropBody(entry.requestId));

  start(params: NetworkCaptureParams, now: number): { startedAt: number } {
    this.ring.clear();
    this.options = resolveOptions(params);
    this.state = "running";
    return { startedAt: now };
  }

  stop(): void {
    this.requireStarted();
    this.state = "stopped";
  }

  started(exchange: Exchange): void {
    if (!this.matches(exchange)) return;
    const entry = this.view(exchange);
    if (this.options.captureResponseBodies) entry.bodyState = "capturing";
    this.ring.push(entry);
  }

  finished(exchange: Exchange): void {
    const old = this.ring.find((entry) => entry.requestId === exchange.requestId);
    if (old === undefined) return;
    const entry = this.view(exchange);
    this.ring.replace(old, entry);
    this.storeBody(entry, exchange.body);
  }

  read(params: ReadCapturedRequestsParams): ReadCapturedRequestsResult {
    this.requireStarted();
    const page = this.ring.read(params, (entry) => anyGlobMatches(params.urls, entry.url));
    return {
      requests: page.entries.map((entry) => structuredClone(entry)),
      cursor: page.cursor,
      truncated: page.truncated,
      capturing: this.state === "running",
    };
  }

  body(params: ReadResponseBodyParams): CapturedBody {
    this.requireStarted();
    const entry = this.ring.find((candidate) => candidate.requestId === params.requestId);
    if (entry === undefined) throw new EngineRpcError("no_such_request", `no captured request ${params.requestId}`);
    if (entry.bodyState === "evicted") throw new EngineRpcError("body_evicted", `the session body budget dropped the body of ${params.requestId}`);
    const held = this.bodies.get(entry.requestId) ?? Buffer.alloc(0);
    const offset = Math.max(params.offset ?? 0, 0);
    const length = clamp(params.length, CAPTURE_LIMITS.bodyChunkBytesMax, CAPTURE_LIMITS.bodyChunkBytesMax);
    const chunk = held.subarray(offset, offset + length);
    return {
      requestId: entry.requestId,
      bodyState: entry.bodyState,
      offset,
      size: chunk.length,
      totalSize: held.length,
      dataBase64: chunk.toString("base64"),
      eof: entry.bodyState !== "capturing" && offset + chunk.length >= held.length,
    };
  }

  reset(): void {
    this.ring.clear();
    this.state = "never";
    this.options = resolveOptions({});
  }

  private requireStarted(): void {
    if (this.state === "never") throw new EngineRpcError("capture_not_started", "call startNetworkCapture first");
  }

  private matches(exchange: Exchange): boolean {
    const { urls, resourceTypes, sources } = this.options;
    if (this.state !== "running") return false;
    if (resourceTypes !== undefined && !resourceTypes.includes(exchange.resourceType)) return false;
    if (sources !== undefined && !sources.includes(exchange.source)) return false;
    return anyGlobMatches(urls, exchange.url) || exchange.redirects.some((hop) => anyGlobMatches(urls, hop.url));
  }

  private view(exchange: Exchange): CapturedRequest {
    this.seq += 1;
    const requestCap = this.options.captureRequestBodies ? this.options.maxRequestBodyBytes : null;
    return capturedView(exchange, this.seq, this.options.rawHeaders, requestCap);
  }

  private storeBody(entry: CapturedRequest, body: Buffer): void {
    if (!this.options.captureResponseBodies || entry.state === "failed" || body.length === 0) {
      entry.bodyState = "none";
      return;
    }
    const kept = body.subarray(0, this.options.maxResponseBodyBytes);
    entry.bodyState = kept.length < body.length ? "truncated" : "complete";
    entry.bodySize = kept.length;
    this.bodies.set(entry.requestId, kept);
    this.heldBytes += kept.length;
    this.evictOverBudget();
  }

  private evictOverBudget(): void {
    for (const requestId of this.bodies.keys()) {
      if (this.heldBytes <= this.options.maxTotalBodyBytes) return;
      this.dropBody(requestId);
      const entry = this.ring.find((candidate) => candidate.requestId === requestId);
      if (entry !== undefined) {
        entry.bodyState = "evicted";
        entry.bodySize = 0;
      }
    }
  }

  private dropBody(requestId: string): void {
    const body = this.bodies.get(requestId);
    if (body === undefined) return;
    this.heldBytes -= body.length;
    this.bodies.delete(requestId);
  }
}
