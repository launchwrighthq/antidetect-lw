// An in-process HTTP fake of the createTask protocol (spec 2.7, 3.3). It listens on
// 127.0.0.1, records every request, and answers each path from a queue of replies,
// then from a default: a task id, a ready solution with every answer field, a balance.
// Point an entry at it with atFake(entry, fake). fakeSolverContext and fakeDelivery
// give a provider solver the rest of what one try needs.

import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo, Socket } from "node:net";
import { defaultSolverSettings } from "@antidetect/contracts";
import type { AutomationClient } from "@antidetect/engine-host";
import type { CreateTaskProvider } from "../../src/solvers/providers/registry.ts";
import type { AnswerDelivery, Challenge, ProviderAnswer, SolverContext } from "../../src/solvers/types.ts";
import type { WarmupClock } from "../../src/warmup/clock.ts";

export interface FakeRequest {
  path: string;
  body: Record<string, unknown>;
}

export interface FakeReply {
  /** HTTP status; default 200. */
  status?: number;
  /** JSON body; ignored when raw is set. */
  body?: unknown;
  /** A body sent as it is, such as an HTML error page. */
  raw?: string;
  /** Wait before the answer, for the request timeout. */
  delayMs?: number;
}

export interface FakeProvider {
  baseUrl: string;
  /** Every request in arrival order. */
  requests: FakeRequest[];
  /** The requests of one path, such as "/createTask". */
  requestsTo(path: string): FakeRequest[];
  /** Queue replies for the next calls of path; when they run out, the default answers. */
  reply(path: string, ...replies: FakeReply[]): void;
  close(): Promise<void>;
}

export const FAKE_SOLUTION = Object.freeze({
  token: "fake-token",
  gRecaptchaResponse: "fake-grecaptcha",
  text: "fake-text",
  cookies: { cf_clearance: "fake-clearance" },
  userAgent: "FakeProvider/1.0",
});

export const FAKE_BALANCE = 12.5;

/** The error body of the protocol, such as providerError("ERROR_ZERO_BALANCE"). */
export function providerError(code: string, description = "fake provider error"): FakeReply {
  return { body: { errorId: 1, errorCode: code, errorDescription: description } };
}

/** A ready getTaskResult body with this solution. */
export function ready(solution: Record<string, unknown>): FakeReply {
  return { body: { errorId: 0, status: "ready", solution } };
}

export const PROCESSING: FakeReply = { body: { errorId: 0, status: "processing" } };

/** A copy of entry that calls the fake, with a 1 ms poll unless pollMs is given. */
export function atFake<T extends CreateTaskProvider>(entry: T, fake: FakeProvider, pollMs = 1): T {
  return { ...entry, baseUrl: fake.baseUrl, pollMs };
}

function defaultReply(path: string, taskCount: number): FakeReply {
  if (path === "/createTask") return { body: { errorId: 0, taskId: `task-${taskCount}` } };
  if (path === "/getTaskResult") return ready({ ...FAKE_SOLUTION });
  if (path === "/getBalance") return { body: { errorId: 0, balance: FAKE_BALANCE } };
  return { body: { errorId: 0 } };
}

async function readBody(request: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  const text = Buffer.concat(chunks).toString("utf8");
  return text ? (JSON.parse(text) as Record<string, unknown>) : {};
}

export async function startFakeProvider(): Promise<FakeProvider> {
  const requests: FakeRequest[] = [];
  const queues = new Map<string, FakeReply[]>();
  const sockets = new Set<Socket>();

  const server = createServer((request: IncomingMessage, response: ServerResponse) => {
    void (async () => {
      const path = new URL(request.url ?? "/", "http://fake").pathname;
      requests.push({ path, body: await readBody(request) });
      const reply = queues.get(path)?.shift() ?? defaultReply(path, requests.filter((r) => r.path === "/createTask").length);
      if (reply.delayMs) await new Promise((resolve) => setTimeout(resolve, reply.delayMs));
      if (response.destroyed) return;
      response.writeHead(reply.status ?? 200, { "content-type": reply.raw === undefined ? "application/json" : "text/html" });
      response.end(reply.raw ?? JSON.stringify(reply.body ?? {}));
    })();
  });
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;

  return {
    baseUrl: `http://127.0.0.1:${port}`,
    requests,
    requestsTo: (path) => requests.filter((r) => r.path === path),
    reply(path, ...replies) {
      queues.set(path, [...(queues.get(path) ?? []), ...replies]);
    },
    close() {
      for (const socket of sockets) socket.destroy();
      return new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
    },
  };
}

/** A clock whose sleep returns at once and moves the time forward, so a poll loop runs with no wait. */
export function instantClock(start = new Date("2026-12-02T10:00:00Z")): WarmupClock {
  let nowMs = start.getTime();
  return {
    now: () => new Date(nowMs),
    async sleep(ms, signal) {
      if (signal?.aborted) throw signal.reason;
      nowMs += Math.max(0, ms);
    },
  };
}

export interface FakeContext extends SolverContext {
  /** Every log line, info and warn, in order. */
  lines: string[];
  /** The screenshot calls of the automation stub. */
  screenshots: unknown[];
}

/** A context with the default settings, no proxy, an instant clock and an automation stub that only takes screenshots. */
export function fakeSolverContext(overrides: Partial<SolverContext> = {}): FakeContext {
  const lines: string[] = [];
  const screenshots: unknown[] = [];
  const automation = {
    async screenshot(params: unknown) {
      screenshots.push(params);
      return { format: "png", width: 120, height: 40, dataBase64: "aW1hZ2U=" };
    },
  } as unknown as AutomationClient;
  return {
    automation,
    tabId: "tab-1",
    profileId: "profile-1",
    signal: new AbortController().signal,
    clock: instantClock(),
    random: () => 0.5,
    proxy: undefined,
    userAgent: "Mozilla/5.0 (X11; Linux x86_64) FakeProfile/141",
    settings: defaultSolverSettings(),
    log: { info: (line) => lines.push(line), warn: (line) => lines.push(line) },
    ...overrides,
    lines,
    screenshots,
  };
}

export interface FakeDelivery extends AnswerDelivery {
  /** Every delivered answer in order. */
  delivered: { challenge: Challenge; answer: ProviderAnswer }[];
}

/** A delivery that records answers; checkSuccess gives the next value of results, then the last one. */
export function fakeDelivery(...results: boolean[]): FakeDelivery {
  const delivered: FakeDelivery["delivered"] = [];
  const queue = results.length > 0 ? [...results] : [true];
  return {
    delivered,
    async deliverToken(challenge, answer) {
      delivered.push({ challenge, answer });
    },
    async checkSuccess() {
      return queue.length > 1 ? (queue.shift() as boolean) : (queue[0] as boolean);
    },
  };
}
