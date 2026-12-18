// Network capture and response waits of the engine IPC (browser-client spec
// 2.2 and 2.3). A loader proxy in the browser process records them; no
// DevTools agent attaches. engine-ipc.md documents each method and limit.

import type { FrameId } from "./engineFrames.ts";

const KIB = 1024;
const MIB = 1024 * KIB;

export const CAPTURE_LIMITS = {
  responseBodyBytesDefault: MIB,
  responseBodyBytesMax: 16 * MIB,
  requestBodyBytesDefault: 64 * KIB,
  requestBodyBytesMax: MIB,
  sessionBodyBytesDefault: 64 * MIB,
  sessionBodyBytesMax: 256 * MIB,
  ringEntries: 2000,
  bodyChunkBytesMax: 4 * MIB,
  readLimitDefault: 500,
} as const;

// An armed response wait with no outcome call by expireMs after the arm is
// dropped with its record and body; a later outcome call gets no_such_wait.
export const RESPONSE_WAIT_EXPIRE_MS = { default: 120000, max: 600000 } as const;

// navigation: a frame navigation. document: a subresource of a frame
// document. The worker kinds cover the worker script and its requests.
export type CaptureSource =
  | "navigation"
  | "document"
  | "dedicatedWorker"
  | "sharedWorker"
  | "serviceWorker"
  | "prefetch";

export interface HeaderEntry {
  name: string;
  value: string;
}

// Wire order, with repeated names kept (two Set-Cookie lines stay two).
export type HeaderList = HeaderEntry[];

// A URL glob: "*" matches any run of characters, "/" included. Every other
// character is literal, "?" too. The glob must match the whole URL.
export type UrlGlob = string;

export interface NetworkCaptureParams {
  urls?: UrlGlob[];
  resourceTypes?: string[];
  sources?: CaptureSource[];
  captureRequestBodies?: boolean;
  captureResponseBodies?: boolean;
  maxRequestBodyBytes?: number;
  maxResponseBodyBytes?: number;
  maxTotalBodyBytes?: number;
  rawHeaders?: boolean;
}

export interface StartNetworkCaptureResult {
  startedAt: number;
}

export type RequestBodyPart =
  | { type: "bytes"; size: number; truncated: boolean; dataBase64: string }
  | { type: "blob"; size: number; truncated: boolean; dataBase64: string }
  | { type: "file"; path: string; offset: number; size: number }
  | { type: "stream"; skipped: true };

export type CaptureState = "pending" | "responded" | "complete" | "failed";

// none: no body or bodies off. capturing: the tee still runs. truncated: the
// cap cut it, the page got all of it. evicted: the session budget dropped it.
// skipped: not teed, such as a download.
export type BodyState = "none" | "capturing" | "complete" | "truncated" | "evicted" | "skipped";

export interface RedirectHop {
  url: string;
  status: number;
  responseHeaders: HeaderList;
}

export interface CapturedRequest {
  requestId: string;
  // The seq of the last change of this entry. A later read returns the entry
  // again after a change, so a reader merges entries by requestId.
  seq: number;
  state: CaptureState;
  method: string;
  // The final URL, after every redirect.
  url: string;
  redirects: RedirectHop[];
  resourceType: string;
  source: CaptureSource;
  // Absent for sharedWorker and serviceWorker requests.
  frameId?: FrameId;
  navigationId?: string;
  requestHeaders: HeaderList;
  requestBody?: RequestBodyPart[];
  rawRequestHeaders?: HeaderList;
  status?: number;
  statusText?: string;
  mimeType?: string;
  responseHeaders?: HeaderList;
  rawResponseHeaders?: HeaderList;
  fromCache?: boolean;
  bodyState: BodyState;
  // Decoded body bytes held by the engine.
  bodySize: number;
  netError?: string;
  // Milliseconds since the Unix epoch.
  startedAt: number;
  respondedAt?: number;
  endedAt?: number;
}

export interface ReadCapturedRequestsParams {
  since?: number;
  limit?: number;
  urls?: UrlGlob[];
}

export interface ReadCapturedRequestsResult {
  requests: CapturedRequest[];
  cursor: number;
  truncated: boolean;
  capturing: boolean;
}

export interface ReadResponseBodyParams {
  requestId: string;
  offset?: number;
  length?: number;
}

export interface CapturedBody {
  requestId: string;
  bodyState: BodyState;
  offset: number;
  // Bytes in this chunk, and decoded bytes held for the whole body.
  size: number;
  totalSize: number;
  dataBase64: string;
  // True when offset + size reaches totalSize and the body no longer grows.
  eof: boolean;
}

export interface ResponseWaitParams {
  url: UrlGlob;
  method?: string;
  status?: number;
  maxBodyBytes?: number;
  // 1 to RESPONSE_WAIT_EXPIRE_MS.max; default RESPONSE_WAIT_EXPIRE_MS.default.
  expireMs?: number;
}

export interface ArmResponseWaitResult {
  waitId: string;
}

export interface ResponseWaitOutcomeParams {
  waitId: string;
  waitMs: number;
}

export interface ResponseWaitOutcome {
  request: CapturedRequest;
  body: { dataBase64: string; size: number; truncated: boolean };
}
