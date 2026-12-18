// The early end of a proxy check: a proxy that takes the connection and never answers holds no
// socket after the abort.

import { afterEach, describe, expect, it } from "vitest";
import { once } from "node:events";
import { createServer, type AddressInfo, type Socket } from "node:net";
import type { ProxyConfig } from "@antidetect/contracts";
import { createHttpProxyChecker } from "../src/index.ts";

let stop: () => void = () => {};

afterEach(() => stop());

async function startSilentProxy(): Promise<{ port: number; reached: Promise<Socket> }> {
  const server = createServer((socket) => void socket.on("error", () => socket.destroy()).resume());
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const reached = once(server, "connection").then(([socket]) => socket as Socket);
  stop = () => void server.close();
  return { port: (server.address() as AddressInfo).port, reached };
}

const LOGIN = { username: "user", password: "pass" };

describe("the abort of a proxy check", () => {
  it.each([
    ["HTTP", {}],
    ["HTTP with a login", { ...LOGIN }],
    ["SOCKS5 with a login", { type: "SOCKS5" as const, ...LOGIN }],
  ])("ends the read of a silent %s proxy and closes its connection", async (_name, extra) => {
    const { port, reached } = await startSilentProxy();
    const proxy: ProxyConfig = { type: "HTTP", host: "127.0.0.1", port, ...extra };
    const checker = createHttpProxyChecker({ exitIpEchoUrl: "http://echo.example.com/ip", geoBaseUrl: "http://echo.example.com/geo" });
    const abort = new AbortController();
    const result = checker.check(proxy, undefined, abort.signal);
    const socket = await reached;
    const closed = once(socket, "close");
    abort.abort();
    expect(await result).toMatchObject({ reachable: false });
    await closed;
  }, 5_000);
});
