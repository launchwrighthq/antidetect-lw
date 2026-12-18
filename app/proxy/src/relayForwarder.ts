// Forward one CONNECT tunnel or plain HTTP request of the browser through an
// upstream: a fixed proxy, or the current lease of a manager. An upstream failure
// answers 502, never 407, so the browser shows no proxy login prompt. A page can
// read the body of a plain http reply, so the 502 is empty and only
// onUpstreamError gets the reason, which holds no credentials.

import { request as httpRequest, type ClientRequest, type IncomingMessage, type ServerResponse } from "node:http";
import type { Socket } from "node:net";
import type { Duplex } from "node:stream";
import type { ProxyConfig } from "@antidetect/contracts";
import { connectDirect, isLeaseManager, throughRoute, type DirectConnect } from "./leaseRoute.ts";
import type { LeaseManager } from "./lease/types.ts";
import type { RelayHandlers } from "./relayListener.ts";
import {
  authorityOf,
  basicProxyAuthorization,
  connectToProxy,
  openUpstreamTunnel,
  proxyLabel,
  UpstreamProxyError,
  type TunnelTarget,
} from "./upstreamTunnel.ts";

export interface UpstreamForwarderOptions {
  // Gets each socket that the forwarder opens, so its owner can end it.
  track: (socket: Duplex) => void;
  onUpstreamError?: (error: Error) => void;
  // The upstream carried a request. An error status of the site counts too.
  onUpstreamOk?: () => void;
  // For a DIRECT route of a lease only. A fixed proxy never uses it.
  directConnect?: DirectConnect;
}

// Takes what the upstream did with one request.
interface Outcome {
  ok(): void;
  failed(error: unknown): void;
}

const MAX_BUFFERED_BODY_BYTES = 16 * 1024 * 1024;

// Headers that belong to one hop and never pass the relay.
const HOP_HEADERS = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "proxy-connection",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);

// An error after the connect can come from the site, so it is no UpstreamProxyError and
// leaseFaultOf reads no fault in it.
function relayErrorOf(error: unknown, label: string): Error {
  if (error instanceof UpstreamProxyError) return error;
  return new Error(`the ${label} failed: ${error instanceof Error ? error.message : String(error)}`);
}

export function createUpstreamForwarder(
  upstream: ProxyConfig | LeaseManager,
  options: UpstreamForwarderOptions,
): RelayHandlers {
  const { track } = options;
  const leased = isLeaseManager(upstream);
  const label = leased ? `${upstream.source.name} lease relay` : proxyLabel(upstream);
  const outcome: Outcome = {
    ok: () => options.onUpstreamOk?.(),
    failed: (error) => options.onUpstreamError?.(relayErrorOf(error, label)),
  };

  if (!leased) {
    const dial = (target: TunnelTarget): Promise<Socket> => openUpstreamTunnel(upstream, target, track);
    return {
      request: (req, res) => forwardPlainRequest(upstream, req, res, track, outcome),
      tunnel: (req, client, head) => forwardTunnel(dial, req, client, head, track, outcome),
    };
  }
  const directConnect = options.directConnect ?? connectDirect;
  const dial = (target: TunnelTarget): Promise<Socket> =>
    throughRoute(upstream, `https://${authorityOf(target)}/`, target, (proxy) =>
      proxy ? openUpstreamTunnel(proxy, target, track) : directConnect(target),
    );
  return {
    request: (req, res) => void forwardLeasePlainRequest(upstream, directConnect, req, res, track, outcome),
    tunnel: (req, client, head) => forwardTunnel(dial, req, client, head, track, outcome),
  };
}

export function refuseTunnel(client: Duplex): void {
  client.end("HTTP/1.1 502 Bad Gateway\r\ncontent-length: 0\r\nconnection: close\r\n\r\n");
}

export function answerBadGateway(res: ServerResponse): void {
  if (res.headersSent) res.destroy();
  else res.writeHead(502, { "content-length": "0" }).end();
}

function forwardTunnel(
  dial: (target: TunnelTarget) => Promise<Socket>,
  req: IncomingMessage,
  client: Duplex,
  head: Buffer,
  track: (socket: Duplex) => void,
  outcome: Outcome,
): void {
  client.on("error", () => client.destroy());
  const target = parseAuthority(req.url ?? "");
  if (!target) {
    client.end(textResponse(400, "Bad Request", `the relay needs CONNECT host:port, got ${req.url ?? ""}`));
    return;
  }
  dial(target).then(
    (tunnel) => {
      outcome.ok();
      track(tunnel);
      if (client.destroyed) {
        tunnel.destroy();
        return;
      }
      client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (head.length > 0) tunnel.write(head);
      tunnel.on("error", () => client.destroy());
      tunnel.on("close", () => client.destroy());
      client.on("close", () => tunnel.destroy());
      tunnel.pipe(client);
      client.pipe(tunnel);
      tunnel.resume();
    },
    (error: unknown) => {
      outcome.failed(error);
      refuseTunnel(client);
    },
  );
}

// The absolute http:// URL of a plain proxy request, or null after a 400.
function plainRequestUrl(req: IncomingMessage, res: ServerResponse): URL | null {
  const url = URL.parse(req.url ?? "");
  if (url?.protocol === "http:") return url;
  res.writeHead(400, { "content-type": "text/plain" }).end(`the relay takes absolute http:// URLs, got ${req.url ?? ""}`);
  return null;
}

// Chrome sends a plain http:// request to a proxy in absolute form. An HTTP or
// HTTPS upstream takes the same absolute form with Proxy-Authorization. A
// SOCKS5 upstream gets a tunnel to the origin and the request in origin form.
function forwardPlainRequest(
  upstream: ProxyConfig,
  req: IncomingMessage,
  res: ServerResponse,
  track: (socket: Duplex) => void,
  outcome: Outcome,
): void {
  const url = plainRequestUrl(req, res);
  if (!url) return;

  const headers = forwardedHeaders(req.rawHeaders);
  headers.push(["connection", "close"]);
  const target = urlTarget(url);
  const outgoing = openPlainRequest(plainHop(upstream, url, target, track), req.method, headers, track);

  outgoing.on("response", (incoming) => {
    if (incoming.statusCode === 407) {
      incoming.resume();
      outcome.failed(new UpstreamProxyError(`the ${proxyLabel(upstream)} rejected the credentials (HTTP 407)`, { status: 407 }));
      answerBadGateway(res);
      return;
    }
    outcome.ok();
    res.writeHead(incoming.statusCode ?? 502, incoming.statusMessage, forwardedHeaders(incoming.rawHeaders).flat());
    incoming.pipe(res);
  });
  outgoing.on("error", (error) => {
    outcome.failed(error);
    answerBadGateway(res);
  });
  req.pipe(outgoing);
}

interface PlainHop {
  // The proxy that carries the request, or null for a DIRECT route.
  proxy: ProxyConfig | null;
  connect: () => Promise<Socket>;
  path: string;
  authorization?: string;
}

// An HTTP or HTTPS proxy takes the absolute form with Proxy-Authorization. A
// SOCKS5 proxy gets a tunnel to the origin and the origin form.
function plainHop(proxy: ProxyConfig, url: URL, target: TunnelTarget, track: (socket: Duplex) => void): PlainHop {
  if (proxy.type === "SOCKS5") {
    return { proxy, connect: () => openUpstreamTunnel(proxy, target, track), path: `${url.pathname}${url.search}` };
  }
  const hop: PlainHop = { proxy, connect: () => connectToProxy(proxy), path: url.href };
  const authorization = basicProxyAuthorization(proxy);
  if (authorization) hop.authorization = authorization;
  return hop;
}

function directHop(url: URL, connect: () => Promise<Socket>): PlainHop {
  return { proxy: null, connect, path: `${url.pathname}${url.search}` };
}

function openPlainRequest(
  hop: PlainHop,
  method: string | undefined,
  headers: [string, string][],
  track: (socket: Duplex) => void,
): ClientRequest {
  const sent: [string, string][] = hop.authorization ? [...headers, ["proxy-authorization", hop.authorization]] : headers;
  return httpRequest({
    method,
    path: hop.path,
    headers: sent.flat(),
    createConnection: (_options, done) => {
      hop.connect().then(
        (socket) => {
          track(socket);
          done(null, socket);
          // The handshake paused the socket. Resume it once the HTTP client
          // listens, so no byte of the reply is lost.
          setImmediate(() => socket.resume());
        },
        (error: Error) => done(error, undefined as unknown as Socket),
      );
      return undefined;
    },
  });
}

// A plain request on a lease buffers its body, so a retry on a new lease can
// send it again. Only a 407 counts as an upstream failure here: any other
// status can come from the origin.
async function forwardLeasePlainRequest(
  manager: LeaseManager,
  directConnect: DirectConnect,
  req: IncomingMessage,
  res: ServerResponse,
  track: (socket: Duplex) => void,
  outcome: Outcome,
): Promise<void> {
  const url = plainRequestUrl(req, res);
  if (!url) return;
  const headers = forwardedHeaders(req.rawHeaders);
  headers.push(["connection", "close"]);
  const target = urlTarget(url);
  try {
    const body = await readBody(req, MAX_BUFFERED_BODY_BYTES);
    const incoming = await throughRoute(manager, url.href, target, (proxy) => {
      const hop = proxy ? plainHop(proxy, url, target, track) : directHop(url, () => directConnect(target));
      return sendPlain(hop, req.method, headers, body, track, () => res.destroy());
    });
    outcome.ok();
    res.writeHead(incoming.statusCode ?? 502, incoming.statusMessage, forwardedHeaders(incoming.rawHeaders).flat());
    incoming.on("error", () => res.destroy());
    incoming.pipe(res);
  } catch (error) {
    outcome.failed(error);
    answerBadGateway(res);
  }
}

// Resolves with the response. A 407 from a proxy rejects with an upstream
// error. An error after the response calls onLateError.
function sendPlain(
  hop: PlainHop,
  method: string | undefined,
  headers: [string, string][],
  body: Buffer,
  track: (socket: Duplex) => void,
  onLateError: () => void,
): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    let state: "pending" | "resolved" | "rejected" = "pending";
    const outgoing = openPlainRequest(hop, method, headers, track);
    outgoing.on("response", (incoming) => {
      if (hop.proxy && incoming.statusCode === 407) {
        state = "rejected";
        incoming.resume();
        reject(new UpstreamProxyError(`the ${proxyLabel(hop.proxy)} rejected the credentials (HTTP 407)`, { status: 407 }));
        return;
      }
      state = "resolved";
      resolve(incoming);
    });
    outgoing.on("error", (error) => {
      if (state === "resolved") onLateError();
      if (state !== "pending") return;
      state = "rejected";
      reject(error);
    });
    outgoing.end(body);
  });
}

function readBody(req: IncomingMessage, maxBytes: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxBytes) req.destroy(new Error(`the relay buffers ${maxBytes} request body bytes at most`));
      else chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function urlTarget(url: URL): TunnelTarget {
  return { host: url.hostname.replace(/^\[|\]$/g, ""), port: Number(url.port || 80) };
}

function forwardedHeaders(rawHeaders: string[]): [string, string][] {
  const pairs: [string, string][] = [];
  for (let index = 0; index + 1 < rawHeaders.length; index += 2) {
    const name = rawHeaders[index]!;
    if (!HOP_HEADERS.has(name.toLowerCase())) pairs.push([name, rawHeaders[index + 1]!]);
  }
  return pairs;
}

function parseAuthority(authority: string): TunnelTarget | null {
  const match = /^(?:\[([^\]]+)\]|([^:]+)):(\d{1,5})$/.exec(authority);
  if (!match) return null;
  const port = Number(match[3]);
  if (port < 1 || port > 65535) return null;
  return { host: match[1] ?? match[2]!, port };
}

function textResponse(status: number, reason: string, body: string): string {
  const bytes = Buffer.byteLength(body, "utf8");
  return `HTTP/1.1 ${status} ${reason}\r\ncontent-type: text/plain\r\ncontent-length: ${bytes}\r\nconnection: close\r\n\r\n${body}`;
}
