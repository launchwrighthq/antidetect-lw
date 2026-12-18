// One request of a fake page and its headers. A page fixture declares a
// RequestSpec; buildExchange turns it into the record the capture, the
// response waits and readNetwork share. The headers follow Chrome: the loader
// request holds what the page and the browser set, and the raw lists add what
// the network service sends and receives, Cookie and Set-Cookie included.

import type {
  CaptureSource,
  CaptureState,
  Cookie,
  DeviceConfig,
  FrameId,
  HeaderList,
  RedirectHop,
} from "@antidetect/contracts";
import type { TakenRoute } from "./proxyRoutes.ts";

export interface ResponseSpec {
  status: number;
  mimeType: string;
  headers?: HeaderList;
  body: Buffer;
  setCookies?: Cookie[];
}

export interface RequestSpec {
  method: string;
  // Absolute, the final URL after redirects.
  url: string;
  resourceType: string;
  source: CaptureSource;
  headers?: HeaderList;
  body?: Buffer;
  redirects?: { url: string; status: number }[];
  response: ResponseSpec | { netError: string };
  // Time until the response arrives. 0 or absent answers within the call.
  latencyMs?: number;
}

export interface Exchange {
  requestId: string;
  // Start order across the session. A response wait matches a later start.
  order: number;
  method: string;
  url: string;
  redirects: RedirectHop[];
  resourceType: string;
  source: CaptureSource;
  route: TakenRoute;
  frameId?: FrameId;
  navigationId?: string;
  requestHeaders: HeaderList;
  rawRequestHeaders: HeaderList;
  requestBody?: Buffer;
  state: CaptureState;
  status?: number;
  statusText?: string;
  mimeType?: string;
  responseHeaders?: HeaderList;
  rawResponseHeaders?: HeaderList;
  // The decoded body. Empty until the response arrives.
  body: Buffer;
  netError?: string;
  startedAt: number;
  respondedAt?: number;
  endedAt?: number;
}

export interface ExchangeOrigin {
  device: DeviceConfig;
  route: TakenRoute;
  // The URL of the document that sends the request, absent for a navigation
  // the browser starts.
  initiatorUrl?: string;
  frameId?: FrameId;
  navigationId?: string;
  cookieHeader?: string;
}

const STATUS_TEXT: Record<number, string> = {
  200: "OK",
  201: "Created",
  204: "No Content",
  302: "Found",
  400: "Bad Request",
  403: "Forbidden",
  404: "Not Found",
  500: "Internal Server Error",
};

export function statusText(status: number): string {
  return STATUS_TEXT[status] ?? "";
}

function header(name: string, value: string): { name: string; value: string } {
  return { name, value };
}

function clientHints(device: DeviceConfig): HeaderList {
  const data = device.navigator.userAgentData;
  const brands = data.brands.map((entry) => `"${entry.brand}";v="${entry.version}"`).join(", ");
  return [
    header("sec-ch-ua", brands),
    header("sec-ch-ua-mobile", data.mobile ? "?1" : "?0"),
    header("sec-ch-ua-platform", `"${data.platform}"`),
  ];
}

function acceptLanguage(device: DeviceConfig): string {
  return device.navigator.languages.map((language, index) => (index === 0 ? language : `${language};q=${(1 - index / 10).toFixed(1)}`)).join(",");
}

function isNavigation(spec: RequestSpec): boolean {
  return spec.source === "navigation";
}

function acceptFor(spec: RequestSpec): string {
  if (isNavigation(spec)) return "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8";
  if (spec.resourceType === "image") return "image/avif,image/webp,image/apng,image/*,*/*;q=0.8";
  return "*/*";
}

function originOf(url: string | undefined): string | undefined {
  if (url === undefined) return undefined;
  try {
    const origin = new URL(url).origin;
    return origin === "null" ? undefined : origin;
  } catch {
    return undefined;
  }
}

function fetchSite(spec: RequestSpec, origin: ExchangeOrigin): string {
  const from = originOf(origin.initiatorUrl);
  if (from === undefined) return "none";
  const to = new URL(spec.url);
  if (to.origin === from) return "same-origin";
  const site = (host: string): string => host.split(".").slice(-2).join(".");
  return site(to.hostname) === site(new URL(from).hostname) ? "same-site" : "cross-site";
}

// A child frame navigation has resourceType "iframe".
function fetchDest(spec: RequestSpec): string {
  if (isNavigation(spec)) return spec.resourceType === "iframe" ? "iframe" : "document";
  if (spec.resourceType === "image" || spec.resourceType === "script") return spec.resourceType;
  return "empty";
}

// The loader request headers: the page and browser part.
export function requestHeaders(spec: RequestSpec, origin: ExchangeOrigin): HeaderList {
  const list: HeaderList = [...clientHints(origin.device)];
  if (isNavigation(spec)) list.push(header("Upgrade-Insecure-Requests", "1"));
  list.push(header("User-Agent", origin.device.navigator.userAgent), header("Accept", acceptFor(spec)));
  list.push(...(spec.headers ?? []));
  return list;
}

// The headers as the network service sends them.
export function rawRequestHeaders(spec: RequestSpec, origin: ExchangeOrigin): HeaderList {
  const url = new URL(spec.url);
  const list: HeaderList = [header("Host", url.host), header("Connection", "keep-alive")];
  list.push(...requestHeaders(spec, origin));
  const from = originOf(origin.initiatorUrl);
  if (from !== undefined && spec.method !== "GET" && spec.method !== "HEAD") list.push(header("Origin", from));
  list.push(
    header("Sec-Fetch-Site", fetchSite(spec, origin)),
    header("Sec-Fetch-Mode", isNavigation(spec) ? "navigate" : spec.resourceType === "image" ? "no-cors" : "cors"),
  );
  if (isNavigation(spec) && origin.initiatorUrl === undefined) list.push(header("Sec-Fetch-User", "?1"));
  list.push(header("Sec-Fetch-Dest", fetchDest(spec)));
  if (origin.initiatorUrl !== undefined) list.push(header("Referer", origin.initiatorUrl));
  list.push(header("Accept-Encoding", "gzip, deflate, br, zstd"), header("Accept-Language", acceptLanguage(origin.device)));
  if (origin.cookieHeader !== undefined) list.push(header("Cookie", origin.cookieHeader));
  return list;
}

export function serializeSetCookie(cookie: Cookie): string {
  const parts = [`${cookie.name}=${cookie.value}`];
  if (cookie.domain.startsWith(".")) parts.push(`Domain=${cookie.domain}`);
  parts.push(`Path=${cookie.path}`);
  if (cookie.expires >= 0) parts.push(`Expires=${new Date(cookie.expires * 1000).toUTCString()}`);
  if (cookie.secure) parts.push("Secure");
  if (cookie.httpOnly) parts.push("HttpOnly");
  if (cookie.sameSite !== "Unspecified") parts.push(`SameSite=${cookie.sameSite}`);
  return parts.join("; ");
}

// The loader never sees Set-Cookie. The raw list holds each line.
export function responseHeaders(response: ResponseSpec): { headers: HeaderList; raw: HeaderList } {
  const headers: HeaderList = [
    header("content-type", response.mimeType),
    header("content-length", String(response.body.length)),
    ...(response.headers ?? []),
  ];
  const raw = [...headers, ...(response.setCookies ?? []).map((cookie) => header("set-cookie", serializeSetCookie(cookie)))];
  return { headers, raw };
}

export function startExchange(spec: RequestSpec, origin: ExchangeOrigin, requestId: string, order: number, now: number): Exchange {
  const exchange: Exchange = {
    requestId,
    order,
    method: spec.method,
    url: spec.url,
    redirects: (spec.redirects ?? []).map((hop) => ({ url: hop.url, status: hop.status, responseHeaders: [header("location", spec.url)] })),
    resourceType: spec.resourceType,
    source: spec.source,
    route: origin.route,
    requestHeaders: requestHeaders(spec, origin),
    rawRequestHeaders: rawRequestHeaders(spec, origin),
    state: "pending",
    body: Buffer.alloc(0),
    startedAt: now,
  };
  if (origin.frameId !== undefined) exchange.frameId = origin.frameId;
  if (origin.navigationId !== undefined) exchange.navigationId = origin.navigationId;
  if (spec.body !== undefined) exchange.requestBody = spec.body;
  return exchange;
}

export function finishExchange(exchange: Exchange, spec: RequestSpec, now: number): void {
  exchange.endedAt = now;
  if ("netError" in spec.response) {
    exchange.state = "failed";
    exchange.netError = spec.response.netError;
    return;
  }
  const { headers, raw } = responseHeaders(spec.response);
  exchange.state = "complete";
  exchange.status = spec.response.status;
  exchange.statusText = statusText(spec.response.status);
  exchange.mimeType = spec.response.mimeType;
  exchange.responseHeaders = headers;
  exchange.rawResponseHeaders = raw;
  exchange.body = spec.response.body;
  exchange.respondedAt = now;
}

export function failExchange(exchange: Exchange, netError: string, now: number): void {
  exchange.state = "failed";
  exchange.netError = netError;
  exchange.endedAt = now;
}
