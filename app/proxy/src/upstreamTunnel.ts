// Open a TCP tunnel to one target through an upstream proxy, with the proxy
// credentials. An HTTP or HTTPS proxy gets CONNECT with Proxy-Authorization:
// Basic. A SOCKS5 proxy gets username/password auth (RFC 1929) and a CONNECT
// that carries the hostname, so the proxy resolves DNS, never this machine.
// An error message names the proxy host and port, never the credentials.

import { connect as netConnect, isIP, isIPv4, type Socket } from "node:net";
import { connect as tlsConnect } from "node:tls";
import type { ProxyConfig } from "@antidetect/contracts";

// status is the HTTP status of the proxy's CONNECT reply. code is the socket
// error code, ETIMEDOUT for a timeout, or a SOCKS5 code: SOCKS_AUTH_REJECTED or
// SOCKS_REPLY_<n> with n from RFC 1928.
export interface UpstreamFailure {
  status?: number;
  code?: string;
}

export class UpstreamProxyError extends Error {
  readonly status?: number;
  readonly code?: string;

  constructor(message: string, failure: UpstreamFailure = {}) {
    super(message);
    this.name = "UpstreamProxyError";
    if (failure.status !== undefined) this.status = failure.status;
    if (failure.code !== undefined) this.code = failure.code;
  }
}

export interface TunnelTarget {
  host: string;
  port: number;
}

const HANDSHAKE_TIMEOUT_MS = 15_000;
const MAX_CONNECT_HEAD_BYTES = 16 * 1024;

// The SOCKS5 reply codes of RFC 1928, section 6.
const SOCKS_REPLY: Record<number, string> = {
  1: "general failure",
  2: "connection not allowed by ruleset",
  3: "network unreachable",
  4: "host unreachable",
  5: "connection refused",
  6: "TTL expired",
  7: "command not supported",
  8: "address type not supported",
};

export function proxyLabel(proxy: ProxyConfig): string {
  return `${proxy.type} proxy ${proxy.host}:${proxy.port}`;
}

export function authorityOf(target: TunnelTarget): string {
  return `${isIP(target.host) === 6 ? `[${target.host}]` : target.host}:${target.port}`;
}

export function basicProxyAuthorization(proxy: ProxyConfig): string | undefined {
  if (!proxy.username) return undefined;
  const raw = `${proxy.username}:${proxy.password ?? ""}`;
  return `Basic ${Buffer.from(raw, "utf8").toString("base64")}`;
}

// A TCP or TLS connection to the proxy itself. The HTTPS type speaks TLS to
// the proxy and verifies its certificate.
export function connectToProxy(proxy: ProxyConfig): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const secure = proxy.type === "HTTPS";
    const socket = secure
      ? tlsConnect({ host: proxy.host, port: proxy.port, servername: isIP(proxy.host) ? undefined : proxy.host })
      : netConnect({ host: proxy.host, port: proxy.port });
    const onError = (error: NodeJS.ErrnoException): void => {
      socket.destroy();
      reject(new UpstreamProxyError(`cannot reach the ${proxyLabel(proxy)}: ${error.message}`, { code: error.code }));
    };
    socket.once("error", onError);
    socket.setTimeout(HANDSHAKE_TIMEOUT_MS, () =>
      onError(Object.assign(new Error("connect timed out"), { code: "ETIMEDOUT" })),
    );
    socket.once(secure ? "secureConnect" : "connect", () => {
      socket.off("error", onError);
      socket.setTimeout(0);
      resolve(socket);
    });
  });
}

// track gets the socket before the handshake, so the caller can end a handshake that hangs.
export async function openUpstreamTunnel(
  proxy: ProxyConfig,
  target: TunnelTarget,
  track?: (socket: Socket) => void,
): Promise<Socket> {
  const socket = await connectToProxy(proxy);
  track?.(socket);
  socket.setTimeout(HANDSHAKE_TIMEOUT_MS, () =>
    socket.destroy(
      new UpstreamProxyError(`the ${proxyLabel(proxy)} did not answer the handshake in time`, { code: "ETIMEDOUT" }),
    ),
  );
  const reader = new HandshakeReader(socket, proxy);
  try {
    if (proxy.type === "SOCKS5") await socksHandshake(reader, socket, proxy, target);
    else await httpConnectHandshake(reader, socket, proxy, target);
  } catch (error) {
    socket.destroy();
    throw error;
  }
  reader.release();
  socket.setTimeout(0);
  return socket;
}

async function httpConnectHandshake(
  reader: HandshakeReader,
  socket: Socket,
  proxy: ProxyConfig,
  target: TunnelTarget,
): Promise<void> {
  const authority = authorityOf(target);
  const lines = [`CONNECT ${authority} HTTP/1.1`, `Host: ${authority}`];
  const authorization = basicProxyAuthorization(proxy);
  if (authorization) lines.push(`Proxy-Authorization: ${authorization}`);
  socket.write(`${lines.join("\r\n")}\r\n\r\n`);

  const head = (await reader.until("\r\n\r\n", MAX_CONNECT_HEAD_BYTES)).toString("latin1");
  const status = Number(/^HTTP\/\d(?:\.\d)? (\d{3})/.exec(head)?.[1]);
  if (status >= 200 && status < 300) return;
  if (status === 407) {
    throw new UpstreamProxyError(`the ${proxyLabel(proxy)} rejected the credentials (HTTP 407)`, { status });
  }
  const shown = Number.isNaN(status) ? "a malformed reply" : `HTTP ${status}`;
  throw new UpstreamProxyError(
    `the ${proxyLabel(proxy)} refused CONNECT to ${authority} (${shown})`,
    Number.isNaN(status) ? {} : { status },
  );
}

async function socksHandshake(
  reader: HandshakeReader,
  socket: Socket,
  proxy: ProxyConfig,
  target: TunnelTarget,
): Promise<void> {
  const withAuth = Boolean(proxy.username);
  socket.write(Buffer.from(withAuth ? [5, 1, 2] : [5, 1, 0]));
  const [version, method] = await reader.exact(2);
  if (version !== 5) throw new UpstreamProxyError(`the ${proxyLabel(proxy)} is not a SOCKS5 server`);
  if (method === 0xff) {
    const offered = withAuth ? "username/password" : "no-auth";
    throw new UpstreamProxyError(`the ${proxyLabel(proxy)} refused the ${offered} method`, { code: "SOCKS_AUTH_REJECTED" });
  }
  if (method === 2) {
    const user = Buffer.from(proxy.username ?? "", "utf8");
    const pass = Buffer.from(proxy.password ?? "", "utf8");
    if (user.length > 255 || pass.length > 255) {
      throw new UpstreamProxyError(`the SOCKS5 username and password are 255 bytes at most each`);
    }
    socket.write(Buffer.concat([Buffer.from([1, user.length]), user, Buffer.from([pass.length]), pass]));
    const [, status] = await reader.exact(2);
    if (status !== 0) {
      throw new UpstreamProxyError(`the ${proxyLabel(proxy)} rejected the credentials`, { code: "SOCKS_AUTH_REJECTED" });
    }
  } else if (method !== 0) {
    throw new UpstreamProxyError(`the ${proxyLabel(proxy)} chose unsupported auth method ${method}`);
  }

  socket.write(socksConnectRequest(target));
  const [, reply, , addressType] = await reader.exact(4);
  if (reply !== 0) {
    const reason = SOCKS_REPLY[reply ?? -1] ?? `code ${reply}`;
    throw new UpstreamProxyError(
      `the ${proxyLabel(proxy)} could not connect to ${target.host}:${target.port}: ${reason}`,
      { code: `SOCKS_REPLY_${reply}` },
    );
  }
  if (addressType === 1) await reader.exact(4 + 2);
  else if (addressType === 4) await reader.exact(16 + 2);
  else if (addressType === 3) await reader.exact((await reader.exact(1))[0]! + 2);
  else throw new UpstreamProxyError(`the ${proxyLabel(proxy)} sent unknown address type ${addressType}`);
}

function socksConnectRequest(target: TunnelTarget): Buffer {
  const port = Buffer.from([target.port >> 8, target.port & 0xff]);
  if (isIPv4(target.host)) {
    const octets = target.host.split(".").map(Number);
    return Buffer.concat([Buffer.from([5, 1, 0, 1, ...octets]), port]);
  }
  if (isIP(target.host) === 6) {
    return Buffer.concat([Buffer.from([5, 1, 0, 4]), ipv6Bytes(target.host), port]);
  }
  const name = Buffer.from(target.host, "utf8");
  if (name.length > 255) throw new UpstreamProxyError(`hostname ${target.host} is longer than 255 bytes`);
  return Buffer.concat([Buffer.from([5, 1, 0, 3, name.length]), name, port]);
}

function ipv6Bytes(address: string): Buffer {
  const [head = "", tail = ""] = address.split("::");
  const headGroups = head ? head.split(":") : [];
  const tailGroups = tail ? tail.split(":") : [];
  const groups = address.includes("::")
    ? [...headGroups, ...Array(8 - headGroups.length - tailGroups.length).fill("0"), ...tailGroups]
    : headGroups;
  const bytes = Buffer.alloc(16);
  groups.forEach((group, index) => bytes.writeUInt16BE(parseInt(group, 16), index * 2));
  return bytes;
}

// Buffer the proxy's handshake bytes. release() hands any bytes past the
// handshake back to the socket, so the tunnel loses none of the target's data.
class HandshakeReader {
  private buffer = Buffer.alloc(0);
  private failure: Error | null = null;
  private wake: (() => void) | null = null;

  constructor(
    private readonly socket: Socket,
    private readonly proxy: ProxyConfig,
  ) {
    socket.on("data", this.onData);
    socket.on("error", this.onError);
    socket.on("close", this.onClose);
  }

  async exact(length: number): Promise<Buffer> {
    while (this.buffer.length < length) await this.more();
    const chunk = this.buffer.subarray(0, length);
    this.buffer = this.buffer.subarray(length);
    return chunk;
  }

  async until(delimiter: string, maxBytes: number): Promise<Buffer> {
    for (;;) {
      const end = this.buffer.indexOf(delimiter);
      if (end >= 0) return this.exact(end + delimiter.length);
      if (this.buffer.length > maxBytes) {
        throw new UpstreamProxyError(`the ${proxyLabel(this.proxy)} sent a reply head over ${maxBytes} bytes`);
      }
      await this.more();
    }
  }

  release(): void {
    this.socket.off("data", this.onData);
    this.socket.off("error", this.onError);
    this.socket.off("close", this.onClose);
    this.socket.pause();
    if (this.buffer.length > 0) this.socket.unshift(this.buffer);
  }

  private more(): Promise<void> {
    if (this.failure) return Promise.reject(this.failure);
    return new Promise((resolve, reject) => {
      this.wake = () => (this.failure ? reject(this.failure) : resolve());
    });
  }

  private readonly onData = (chunk: Buffer): void => {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    this.notify();
  };

  private readonly onError = (error: NodeJS.ErrnoException): void => {
    this.failure =
      error instanceof UpstreamProxyError
        ? error
        : new UpstreamProxyError(`the ${proxyLabel(this.proxy)} failed during the handshake: ${error.message}`, {
            code: error.code,
          });
    this.notify();
  };

  private readonly onClose = (): void => {
    this.failure ??= new UpstreamProxyError(`the ${proxyLabel(this.proxy)} closed the connection during the handshake`);
    this.notify();
  };

  private notify(): void {
    const wake = this.wake;
    this.wake = null;
    wake?.();
  }
}
