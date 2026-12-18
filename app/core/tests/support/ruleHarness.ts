// The outside of the proxy rule tests: HTTP proxies on 127.0.0.1 that log what they carry, a
// proxy check that sends a real request through the proxy, and the calls of the rule routes.

import { createServer, request as httpRequest, type Server } from "node:http";
import { createServer as createTcpServer, type AddressInfo, type Socket } from "node:net";
import type { ProxyConfig, ProxyRulesDto, TabInfo } from "@antidetect/contracts";
import { fakeTabFetch } from "@antidetect/fake-engine";
import type { ProxyChecker, ProxyCheckResult } from "@antidetect/proxy";
import { requestJson, type CoreHarness, type JsonReply } from "./coreHarness.ts";

export const LOGIN = { username: "rule-user-SECRET-1182", password: "rule-pass-SECRET-9305" };
const CHECK_URL = "http://check.example.com/exit";

export interface Upstream {
  name: string;
  port: number;
  // The URLs of the page requests, with no check request.
  targets: string[];
  // True when the last request had the right login.
  authorized: boolean | null;
  // A proxy line for this upstream.
  line: string;
  stop(): Promise<void>;
}

export interface UpstreamExit {
  exitIp: string;
  country: string;
  timezone: string;
}

const EXITS: Record<string, UpstreamExit> = {};

// An HTTP proxy that answers each absolute-form GET with its own name. port 0 takes a free one.
export async function startUpstream(name: string, exit: Partial<UpstreamExit> = {}, login?: typeof LOGIN, port = 0): Promise<Upstream> {
  EXITS[name] = { exitIp: "203.0.113.50", country: "DE", timezone: "Europe/Berlin", ...exit };
  const upstream: Upstream = { name, port: 0, targets: [], authorized: null, line: "", stop: async () => {} };
  const server: Server = createServer((request, response) => {
    if (login) {
      const expected = `Basic ${Buffer.from(`${login.username}:${login.password}`).toString("base64")}`;
      upstream.authorized = request.headers["proxy-authorization"] === expected;
      if (!upstream.authorized) {
        response.writeHead(407).end();
        return;
      }
    }
    if (request.url !== CHECK_URL) upstream.targets.push(request.url ?? "");
    response.end(name);
  });
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
  upstream.port = (server.address() as AddressInfo).port;
  upstream.line = login
    ? `http://${login.username}:${login.password}@127.0.0.1:${upstream.port}`
    : `http://127.0.0.1:${upstream.port}`;
  upstream.stop = () =>
    new Promise<void>((resolve) => {
      server.closeAllConnections();
      server.close(() => resolve());
    });
  return upstream;
}

export interface SilentProxy {
  port: number;
  // The open connections.
  sockets: Set<Socket>;
  stop(): Promise<void>;
}

// Takes each connection and never answers. port 0 takes a free one.
export async function startSilentProxy(port = 0): Promise<SilentProxy> {
  const sockets = new Set<Socket>();
  const server = createTcpServer((socket) => {
    sockets.add(socket);
    socket.on("error", () => socket.destroy()).on("close", () => sockets.delete(socket)).resume();
  });
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
  const stop = () =>
    new Promise<void>((resolve) => {
      for (const socket of sockets) socket.destroy();
      server.close(() => resolve());
    });
  return { port: (server.address() as AddressInfo).port, sockets, stop };
}

function getThrough(proxy: ProxyConfig, signal?: AbortSignal): Promise<{ status: number; body: string }> {
  const headers: Record<string, string> = { host: "check.example.com" };
  if (proxy.username) headers["proxy-authorization"] = `Basic ${Buffer.from(`${proxy.username}:${proxy.password ?? ""}`).toString("base64")}`;
  return new Promise((resolve, reject) => {
    const request = httpRequest({ host: proxy.host, port: proxy.port, path: CHECK_URL, headers, agent: false, ...(signal ? { signal } : {}) }, (response) => {
      let body = "";
      response.on("data", (chunk: Buffer) => (body += chunk.toString()));
      response.on("end", () => resolve({ status: response.statusCode ?? 0, body }));
    });
    request.on("error", reject);
    request.end();
  });
}

// Reads the exit from the name that the upstream answers. A dead proxy is unreachable.
export function upstreamChecker(): ProxyChecker & { checked: ProxyConfig[] } {
  const checked: ProxyConfig[] = [];
  const unreachable = (error: string): ProxyCheckResult => ({ reachable: false, timezoneMismatch: false, dnsThroughProxy: false, webrtcExitOnly: true, error });
  return {
    checked,
    async check(proxy, timezone, signal) {
      checked.push(proxy);
      try {
        const { status, body } = await getThrough(proxy, signal);
        const exit = EXITS[body];
        if (status !== 200 || !exit) return unreachable(`the proxy answered ${status}`);
        const timezoneMismatch = timezone !== undefined && timezone !== exit.timezone;
        return { reachable: true, ...exit, timezoneMismatch, latencyMs: 5, dnsThroughProxy: true, webrtcExitOnly: true };
      } catch (error) {
        return unreachable(`connect to ${proxy.host}:${proxy.port} failed: ${(error as NodeJS.ErrnoException).code}`);
      }
    },
  };
}

// The rule routes of one profile on a running core.
export function ruleApi(harness: CoreHarness, profileId: string) {
  const base = `/api/profiles/${profileId}`;
  const call = <T = Record<string, unknown>>(method: string, path: string, body?: unknown): Promise<JsonReply<T>> => requestJson<T>(harness.base, method, `${base}${path}`, body);
  return {
    call,
    tool: <T = Record<string, unknown>>(name: string, args: Record<string, unknown> = {}) => call<T>("POST", `/tools/${name}`, args),
    async list(): Promise<ProxyRulesDto> {
      const reply = await call<ProxyRulesDto>("GET", "/proxy/rules");
      if (reply.status !== 200) throw new Error(`list failed: ${JSON.stringify(reply.body)}`);
      return reply.body;
    },
    async tabs(): Promise<TabInfo[]> {
      return (await call<{ tabs: TabInfo[] }>("POST", "/tools/list_tabs", {})).body.tabs;
    },
    async newTab(url: string, proxy?: unknown): Promise<TabInfo> {
      const reply = await call<{ tab: TabInfo }>("POST", "/tools/new_tab", { url, ...(proxy === undefined ? {} : { proxy }) });
      if (reply.status !== 200) throw new Error(`new_tab failed: ${JSON.stringify(reply.body)}`);
      return reply.body.tab;
    },
    async fetchFrom(tab: string, url: string) {
      return fakeTabFetch(await harness.socketOf(profileId), tab, url);
    },
  };
}

export type RuleApi = ReturnType<typeof ruleApi>;
