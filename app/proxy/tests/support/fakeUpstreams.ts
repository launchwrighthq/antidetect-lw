// Fake upstream proxies for the relay tests. The HTTP proxy requires
// Proxy-Authorization: Basic, the SOCKS5 server requires RFC 1929 auth. Both
// map the hostname origin.test to 127.0.0.1, so a test proves the hostname
// reached the proxy: this machine cannot resolve origin.test itself.

import { createServer as createHttpServer, request as httpRequest, type Server } from "node:http";
import { connect, createServer as createNetServer, type AddressInfo, type Socket } from "node:net";
import { once } from "node:events";

export const ORIGIN_HOST = "origin.test";

export interface UpstreamEvent {
  kind: "CONNECT" | "PLAIN" | "SOCKS";
  target: string;
  authorized: boolean;
  // SOCKS5 address type of the CONNECT request: 1 IPv4, 3 hostname, 4 IPv6.
  addressType?: number;
}

export interface FakeUpstream {
  port: number;
  events: UpstreamEvent[];
  stop(): Promise<void>;
}

function mapHost(host: string): string {
  return host === ORIGIN_HOST ? "127.0.0.1" : host;
}

async function listen(server: Server | ReturnType<typeof createNetServer>): Promise<number> {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return (server.address() as AddressInfo).port;
}

function stopper(server: Server | ReturnType<typeof createNetServer>, sockets: Set<Socket>): () => Promise<void> {
  return () =>
    new Promise((resolve) => {
      for (const socket of sockets) socket.destroy();
      server.close(() => resolve());
    });
}

export async function startFakeHttpProxy(username: string, password: string): Promise<FakeUpstream> {
  const expected = `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`;
  const events: UpstreamEvent[] = [];
  const sockets = new Set<Socket>();
  const server = createHttpServer((req, res) => {
    const authorized = req.headers["proxy-authorization"] === expected;
    events.push({ kind: "PLAIN", target: req.url ?? "", authorized });
    if (!authorized) {
      res.writeHead(407, { "proxy-authenticate": 'Basic realm="fake"' }).end();
      return;
    }
    const url = new URL(req.url ?? "");
    const headers = { ...req.headers };
    delete headers["proxy-authorization"];
    const outgoing = httpRequest(
      { host: mapHost(url.hostname), port: url.port, path: `${url.pathname}${url.search}`, method: req.method, headers },
      (incoming) => {
        res.writeHead(incoming.statusCode ?? 502, incoming.headers);
        incoming.pipe(res);
      },
    );
    outgoing.on("error", () => res.writeHead(502).end());
    req.pipe(outgoing);
  });
  server.on("connection", (socket: Socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  });
  server.on("connect", (req, client: Socket, head: Buffer) => {
    const authorized = req.headers["proxy-authorization"] === expected;
    events.push({ kind: "CONNECT", target: req.url ?? "", authorized });
    if (!authorized) {
      client.end('HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="fake"\r\n\r\n');
      return;
    }
    const [host = "", port = "0"] = (req.url ?? "").split(":");
    const target = connect(Number(port), mapHost(host), () => {
      client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (head.length > 0) target.write(head);
      target.pipe(client);
      client.pipe(target);
    });
    sockets.add(target);
    target.on("error", () => client.destroy());
    client.on("error", () => target.destroy());
  });
  const port = await listen(server);
  return { port, events, stop: stopper(server, sockets) };
}

export async function startFakeSocks5(username: string, password: string): Promise<FakeUpstream> {
  const events: UpstreamEvent[] = [];
  const sockets = new Set<Socket>();
  const server = createNetServer((client) => {
    sockets.add(client);
    client.once("close", () => sockets.delete(client));
    client.on("error", () => client.destroy());
    void serveSocks(client, username, password, events, sockets);
  });
  const port = await listen(server);
  return { port, events, stop: stopper(server, sockets) };
}

async function serveSocks(
  client: Socket,
  username: string,
  password: string,
  events: UpstreamEvent[],
  sockets: Set<Socket>,
): Promise<void> {
  let buffer = Buffer.alloc(0);
  let wake: (() => void) | null = null;
  const onData = (chunk: Buffer): void => {
    buffer = Buffer.concat([buffer, chunk]);
    wake?.();
  };
  client.on("data", onData);
  const read = async (length: number): Promise<Buffer> => {
    while (buffer.length < length) await new Promise<void>((resolve) => (wake = resolve));
    const chunk = buffer.subarray(0, length);
    buffer = buffer.subarray(length);
    return chunk;
  };

  const [, methodCount] = await read(2);
  const methods = [...(await read(methodCount!))];
  if (!methods.includes(2)) {
    client.end(Buffer.from([5, 0xff]));
    return;
  }
  client.write(Buffer.from([5, 2]));
  const [, userLength] = await read(2);
  const user = (await read(userLength!)).toString("utf8");
  const [passLength] = await read(1);
  const pass = (await read(passLength!)).toString("utf8");
  const authorized = user === username && pass === password;
  if (!authorized) {
    events.push({ kind: "SOCKS", target: "", authorized });
    client.end(Buffer.from([1, 1]));
    return;
  }
  client.write(Buffer.from([1, 0]));

  const [, , , addressType] = await read(4);
  let host: string;
  if (addressType === 3) host = (await read((await read(1))[0]!)).toString("utf8");
  else if (addressType === 1) host = [...(await read(4))].join(".");
  else {
    client.end(Buffer.from([5, 8, 0, 1, 0, 0, 0, 0, 0, 0]));
    return;
  }
  const portBytes = await read(2);
  const port = portBytes.readUInt16BE(0);
  events.push({ kind: "SOCKS", target: `${host}:${port}`, authorized, addressType });

  const target = connect(port, mapHost(host), () => {
    client.off("data", onData);
    client.write(Buffer.from([5, 0, 0, 1, 127, 0, 0, 1, 0, 0]));
    if (buffer.length > 0) target.write(buffer);
    target.pipe(client);
    client.pipe(target);
  });
  sockets.add(target);
  target.on("error", () => client.end(Buffer.from([5, 5, 0, 1, 0, 0, 0, 0, 0, 0])));
}
