// The listener of a local relay: an HTTP proxy server on 127.0.0.1 on an
// ephemeral port. Closing it ends every connection it took.

import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { Duplex } from "node:stream";

export const RELAY_HOST = "127.0.0.1";

export interface SocketSet {
  add(socket: Duplex): void;
  // Ends each socket of the set, and each one that a late connect adds.
  end(): void;
}

export function createSocketSet(): SocketSet {
  const sockets = new Set<Duplex>();
  let ended = false;
  return {
    add(socket) {
      if (ended) {
        socket.destroy();
        return;
      }
      sockets.add(socket);
      socket.once("close", () => sockets.delete(socket));
    },
    end() {
      ended = true;
      for (const socket of sockets) socket.destroy();
    },
  };
}

export interface RelayHandlers {
  request(req: IncomingMessage, res: ServerResponse): void;
  tunnel(req: IncomingMessage, client: Duplex, head: Buffer): void;
}

export interface RelayListener {
  port: number;
  close(): Promise<void>;
}

// A close also ends what the owner added to sockets, such as its upstream sockets.
export async function listenRelay(handlers: RelayHandlers, sockets: SocketSet): Promise<RelayListener> {
  const server = createServer((req, res) => handlers.request(req, res));
  server.on("connection", (socket) => sockets.add(socket));
  server.on("connect", (req: IncomingMessage, client: Duplex, head: Buffer) => handlers.tunnel(req, client, head));

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, RELAY_HOST, () => {
      server.off("error", reject);
      resolve();
    });
  });
  const port = (server.address() as AddressInfo).port;

  let closing: Promise<void> | undefined;
  return {
    port,
    close() {
      closing ??= new Promise<void>((resolve) => {
        server.close(() => resolve());
        sockets.end();
      });
      return closing;
    },
  };
}
