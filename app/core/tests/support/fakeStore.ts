// A local fake of the Chrome Web Store hosts for the catalog tests: the search page, the detail
// page, the icon host and the update service on one node:http server. It records each request.
// No test reaches the network.

import { createServer, type IncomingHttpHeaders, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

export interface FakeAnswer {
  status?: number;
  headers?: Record<string, string>;
  body?: Buffer | string;
  // The server keeps the request open and never answers.
  stall?: boolean;
}

export interface FakeRequest {
  path: string;
  query: URLSearchParams;
  headers: IncomingHttpHeaders;
}

export interface FakeStore {
  origin: string;
  // The update service URL for createWebStoreClient.
  updateUrl: string;
  requests: FakeRequest[];
  // The answer of each path prefix, such as "/search/" or "/icons/metamask". The longest wins.
  answers: Map<string, FakeAnswer>;
  requestsTo(prefix: string): FakeRequest[];
  close(): Promise<void>;
}

function send(response: ServerResponse, answer: FakeAnswer | undefined): void {
  if (answer?.stall) return;
  if (!answer) return void response.writeHead(404).end();
  response.writeHead(answer.status ?? 200, answer.headers ?? {}).end(answer.body ?? "");
}

export async function startFakeStore(): Promise<FakeStore> {
  const requests: FakeRequest[] = [];
  const answers = new Map<string, FakeAnswer>();
  const server: Server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://fake");
    requests.push({ path: decodeURIComponent(url.pathname), query: url.searchParams, headers: request.headers });
    const prefix = [...answers.keys()]
      .filter((candidate) => url.pathname.startsWith(candidate))
      .sort((a, b) => b.length - a.length)[0];
    send(response, prefix === undefined ? undefined : answers.get(prefix));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    origin,
    updateUrl: `${origin}/service/update2/crx`,
    requests,
    answers,
    requestsTo: (prefix) => requests.filter((request) => request.path.startsWith(prefix)),
    async close() {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

// The origin of a port that refuses every connection.
export async function refusingOrigin(): Promise<string> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return `http://127.0.0.1:${port}`;
}
