// A loopback HTTP server for tests. It records each request and answers from a
// route handler. No test reaches a real network; every request lands here.

import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { once } from "node:events";
import type { AddressInfo } from "node:net";

export interface RecordedRequest {
  method: string;
  path: string;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

export interface MockReply {
  status: number;
  json?: unknown;
  text?: string;
}

export type MockRouter = (request: RecordedRequest) => MockReply | undefined;

export interface MockHttpServer {
  baseUrl: string;
  requests: RecordedRequest[];
  stop(): Promise<void>;
}

export async function startMockHttpServer(router: MockRouter): Promise<MockHttpServer> {
  const requests: RecordedRequest[] = [];
  const server: Server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const recorded: RecordedRequest = {
        method: req.method ?? "GET",
        path: req.url ?? "/",
        headers: req.headers,
        body: Buffer.concat(chunks).toString("utf8"),
      };
      requests.push(recorded);
      const reply = router(recorded) ?? { status: 404, json: { error: "no route" } };
      const body = reply.text ?? (reply.json === undefined ? "" : JSON.stringify(reply.json));
      res.writeHead(reply.status, { "content-type": "application/json" });
      res.end(body);
    });
  });

  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${address.port}`;

  return {
    baseUrl,
    requests,
    async stop() {
      server.close();
      await once(server, "close");
    },
  };
}
