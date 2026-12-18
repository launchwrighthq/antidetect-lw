// A reply sent after the HTTP server began to close ends its connection, so the
// close does not wait for a keep-alive client.

import { Agent, request } from "node:http";
import type { AddressInfo } from "node:net";
import Fastify from "fastify";
import { describe, expect, it } from "vitest";
import { closeConnectionsWhileClosing } from "../src/httpClose.ts";

describe("closeConnectionsWhileClosing", () => {
  it("answers a request in flight with connection: close, and the close ends", async () => {
    const app = Fastify({ logger: false });
    closeConnectionsWhileClosing(app);
    let entered = () => {};
    const inHandler = new Promise<void>((resolve) => (entered = resolve));
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    app.get("/slow", async () => {
      entered();
      await gate;
      return { ok: true };
    });
    await app.listen({ host: "127.0.0.1", port: 0 });
    const { port } = app.server.address() as AddressInfo;
    const agent = new Agent({ keepAlive: true });
    try {
      const reply = new Promise<string | undefined>((resolve, reject) => {
        request({ host: "127.0.0.1", port, path: "/slow", agent }, (response) => {
          response.resume();
          response.on("end", () => resolve(response.headers.connection));
        }).on("error", reject).end();
      });
      await inHandler;
      const closed = app.close();
      while (app.server.listening) await new Promise((resolve) => setTimeout(resolve, 5));
      release();
      expect(await reply).toBe("close");
      await closed;
    } finally {
      agent.destroy();
    }
  });
});
