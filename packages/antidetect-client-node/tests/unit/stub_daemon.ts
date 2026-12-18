// A local HTTP stub of the core daemon for the unit tests: scripted answers by method and path,
// and a record of every request it got.

import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";

export interface StubAnswer {
  status?: number;
  body?: unknown;
  raw?: string | Buffer;
  headers?: Record<string, string>;
  delayMs?: number;
}

export interface StubRequest {
  method: string;
  url: string;
  headers: IncomingMessage["headers"];
  body: Buffer;
}

export class StubDaemon {
  readonly requests: StubRequest[] = [];
  readonly #answers = new Map<string, StubAnswer[]>();
  readonly #server: Server;

  private constructor(server: Server) {
    this.#server = server;
  }

  static async start(): Promise<StubDaemon> {
    const server = createServer();
    const stub = new StubDaemon(server);
    server.on("request", (request, response) => {
      const chunks: Buffer[] = [];
      request.on("data", (chunk: Buffer) => chunks.push(chunk));
      request.on("end", () => {
        const record = { method: request.method ?? "", url: request.url ?? "", headers: request.headers, body: Buffer.concat(chunks) };
        stub.requests.push(record);
        const answer = stub.#take(record.method, record.url.split("?")[0] ?? "");
        setTimeout(() => {
          const raw = answer.raw ?? (answer.body === undefined ? "" : JSON.stringify(answer.body));
          const type = answer.raw === undefined ? { "content-type": "application/json" } : {};
          response.writeHead(answer.status ?? 200, { ...type, ...answer.headers });
          response.end(raw);
        }, answer.delayMs ?? 0);
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    return stub;
  }

  get url(): string {
    return `http://127.0.0.1:${(this.#server.address() as AddressInfo).port}`;
  }

  /** Answer method and path (no query) with answer. Several answers play in order; the last repeats. */
  route(method: string, path: string, answer: StubAnswer): void {
    const key = `${method} ${path}`;
    this.#answers.set(key, [...(this.#answers.get(key) ?? []), answer]);
  }

  tool(profileId: string, name: string, answer: StubAnswer): void {
    this.route("POST", `/api/profiles/${profileId}/tools/${name}`, answer);
  }

  /** The profile is running with one default tab and accepts the dialog policy. */
  running(profileId: string, summary: Record<string, unknown> = {}): void {
    this.route("GET", "/api/profiles", { body: [{ id: profileId, tileStatus: "running", ...summary }] });
    this.tool(profileId, "list_tabs", { body: { tabs: [{ id: "t1", url: "about:blank", title: "", windowId: "w1", active: true, default: true }] } });
    this.tool(profileId, "set_dialog_policy", { body: { ok: true } });
  }

  sent(method: string, path: string): StubRequest[] {
    return this.requests.filter((request) => request.method === method && request.url === path);
  }

  close(): Promise<void> {
    this.#server.closeAllConnections();
    return new Promise((resolve, reject) => this.#server.close((error) => (error ? reject(error) : resolve())));
  }

  #take(method: string, path: string): StubAnswer {
    const queue = this.#answers.get(`${method} ${path}`);
    if (queue === undefined || queue.length === 0) return { status: 404, body: { message: `the stub has no route ${method} ${path}` } };
    return queue.length > 1 ? (queue.shift() as StubAnswer) : (queue[0] as StubAnswer);
  }
}
