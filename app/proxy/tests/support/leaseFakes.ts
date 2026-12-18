// Fakes for the lease manager and lease relay tests: a manual clock, a
// scripted source, an unauthenticated HTTP proxy that can answer one fixed
// status, a TCP echo server and relay clients. Every socket stays on 127.0.0.1.

import { createServer as createHttpServer, request as httpRequest } from "node:http";
import { connect, createServer as createNetServer, type AddressInfo, type Socket } from "node:net";
import { once } from "node:events";
import type { Lease, LeaseClock, LeaseFault, LeaseRequest, ProxySource } from "../../src/lease/types.ts";
import { ORIGIN_HOST, type UpstreamEvent } from "./fakeUpstreams.ts";

export interface FakeClock extends LeaseClock {
  advance(ms: number): void;
  pending(): number[];
}

export function createFakeClock(start = 0): FakeClock {
  let time = start;
  let nextId = 1;
  const timers = new Map<number, { at: number; fn: () => void }>();
  return {
    now: () => time,
    setTimeout(fn, ms) {
      const id = nextId++;
      timers.set(id, { at: time + ms, fn });
      return id;
    },
    clearTimeout(handle) {
      timers.delete(handle as number);
    },
    advance(ms) {
      time += ms;
      for (const [id, timer] of [...timers].sort((a, b) => a[1].at - b[1].at)) {
        if (timer.at > time) continue;
        timers.delete(id);
        timer.fn();
      }
    },
    pending: () => [...timers.values()].map((timer) => timer.at),
  };
}

export type SourceStep = Lease | null | Error;

export interface FakeSource extends ProxySource {
  acquires: LeaseRequest[];
  renewals: Array<{ lease: Lease; fault: LeaseFault }>;
}

// Each acquire or renew takes the next step. An Error step throws it.
export function createFakeSource(
  steps: SourceStep[],
  extra: { upstreamHosts?: string[]; route?: (url: string, host: string) => string } = {},
): FakeSource {
  const queue = [...steps];
  const take = (): Lease | null => {
    if (queue.length === 0) throw new Error("the fake source has no step left");
    const step = queue.shift()!;
    if (step instanceof Error) throw step;
    return step;
  };
  const source: FakeSource = {
    kind: "script",
    name: "fake",
    acquires: [],
    renewals: [],
    async acquire(request) {
      source.acquires.push(request);
      const lease = take();
      if (!lease) throw new Error("the fake source gave no lease on acquire");
      return lease;
    },
    async renew(lease, fault) {
      source.renewals.push({ lease, fault });
      return take();
    },
  };
  if (extra.upstreamHosts) Object.assign(source, { upstreamHosts: extra.upstreamHosts });
  const route = extra.route;
  if (route) source.route = async (url, host) => route(url, host);
  return source;
}

export function fakeLease(port: number, extra: Partial<Lease> = {}): Lease {
  return { type: "HTTP", host: "127.0.0.1", port, username: "lease-user", password: "lease-pass", acquiredAt: 0, ...extra };
}

export interface OpenProxy {
  port: number;
  events: UpstreamEvent[];
  stop(): Promise<void>;
}

// An HTTP proxy with no auth. With status set it answers every request with it.
export async function startOpenHttpProxy(status?: number): Promise<OpenProxy> {
  const events: UpstreamEvent[] = [];
  const sockets = new Set<Socket>();
  const server = createHttpServer((req, res) => {
    events.push({ kind: "PLAIN", target: req.url ?? "", authorized: !req.headers["proxy-authorization"] });
    if (status) {
      res.writeHead(status).end();
      return;
    }
    const url = new URL(req.url ?? "");
    const host = url.hostname === ORIGIN_HOST ? "127.0.0.1" : url.hostname;
    const outgoing = httpRequest({ host, port: url.port, path: `${url.pathname}${url.search}`, method: req.method }, (incoming) => {
      res.writeHead(incoming.statusCode ?? 502, incoming.headers);
      incoming.pipe(res);
    });
    outgoing.on("error", () => res.writeHead(502).end());
    req.pipe(outgoing);
  });
  server.on("connection", (socket: Socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  });
  server.on("connect", (req, client: Socket, head: Buffer) => {
    events.push({ kind: "CONNECT", target: req.url ?? "", authorized: !req.headers["proxy-authorization"] });
    if (status) {
      client.end(`HTTP/1.1 ${status} Fake\r\n\r\n`);
      return;
    }
    const [host = "", port = "0"] = (req.url ?? "").split(":");
    const target = connect(Number(port), host === ORIGIN_HOST ? "127.0.0.1" : host, () => {
      client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (head.length > 0) target.write(head);
      target.pipe(client);
      client.pipe(target);
    });
    sockets.add(target);
    target.on("error", () => client.destroy());
    client.on("error", () => target.destroy());
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = (server.address() as AddressInfo).port;
  const stop = (): Promise<void> =>
    new Promise((resolve) => {
      for (const socket of sockets) socket.destroy();
      server.close(() => resolve());
    });
  return { port, events, stop };
}

export async function startEchoServer(): Promise<{ port: number; stop(): Promise<void> }> {
  const sockets = new Set<Socket>();
  const server = createNetServer((socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
    socket.on("error", () => socket.destroy());
    socket.pipe(socket);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = (server.address() as AddressInfo).port;
  const stop = (): Promise<void> =>
    new Promise((resolve) => {
      for (const socket of sockets) socket.destroy();
      server.close(() => resolve());
    });
  return { port, stop };
}

export interface RelayTunnel {
  status: number;
  body: string;
  socket: Socket;
}

// Send CONNECT to the relay. On 200 the socket is the open tunnel; else body
// holds the relay's text reason.
export function openTunnel(relayPort: number, authority: string): Promise<RelayTunnel> {
  return new Promise((resolve, reject) => {
    const outgoing = httpRequest({ host: "127.0.0.1", port: relayPort, method: "CONNECT", path: authority });
    outgoing.on("connect", (response, socket: Socket, head: Buffer) => {
      const status = response.statusCode ?? 0;
      if (status === 200) {
        if (head.length > 0) socket.unshift(head);
        resolve({ status, body: "", socket });
        return;
      }
      let body = head.toString();
      socket.on("data", (chunk: Buffer) => (body += chunk.toString()));
      socket.on("end", () => resolve({ status, body, socket }));
    });
    outgoing.on("error", reject);
    outgoing.end();
  });
}

export function echoOnce(socket: Socket, text: string): Promise<string> {
  return new Promise((resolve, reject) => {
    let received = "";
    const onData = (chunk: Buffer): void => {
      received += chunk.toString();
      if (received.length < text.length) return;
      socket.off("data", onData);
      resolve(received);
    };
    socket.on("data", onData);
    socket.once("error", reject);
    socket.write(text);
  });
}

export function plainGet(relayPort: number, url: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const outgoing = httpRequest(
      { host: "127.0.0.1", port: relayPort, path: url, headers: { host: new URL(url).host } },
      (response) => {
        let body = "";
        response.on("data", (chunk: Buffer) => (body += chunk.toString()));
        response.on("end", () => resolve({ status: response.statusCode ?? 0, body }));
      },
    );
    outgoing.on("error", reject);
    outgoing.end();
  });
}
