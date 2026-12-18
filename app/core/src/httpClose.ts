// Fastify closes the idle connections once, when its close starts. A request in
// flight then keeps its connection alive after the reply, and the close waits
// for the client, such as a launch that ends after the core stopped.

import type { FastifyInstance } from "fastify";

export function closeConnectionsWhileClosing(app: FastifyInstance): void {
  let closing = false;
  app.addHook("preClose", (done) => {
    closing = true;
    done();
  });
  app.addHook("onSend", async (_request, reply) => {
    if (closing) reply.header("connection", "close");
  });
}
