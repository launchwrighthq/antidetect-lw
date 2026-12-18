// A TCP relay between one core and its server replica. cut() resets every open
// connection and refuses new ones, so that core sees a server that does not
// answer while the other core keeps its link (spec 3.3 self-stop, R401).
import { createServer, connect, type Server, type Socket } from "node:net";

export interface NetGate {
  readonly url: string;
  cut(): void;
  restore(): void;
  close(): Promise<void>;
}

export async function openNetGate(upstreamUrl: string): Promise<NetGate> {
  const upstream = new URL(upstreamUrl);
  const sockets = new Set<Socket>();
  let open = true;

  const track = (socket: Socket): void => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
    socket.on("error", () => socket.destroy());
  };

  const server: Server = createServer((client) => {
    track(client);
    if (!open) {
      client.resetAndDestroy();
      return;
    }
    const remote = connect(Number(upstream.port), upstream.hostname);
    track(remote);
    client.pipe(remote).pipe(client);
    client.once("close", () => remote.destroy());
    remote.once("close", () => client.destroy());
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("the net gate has no TCP address");

  return {
    url: `http://127.0.0.1:${address.port}`,
    cut() {
      open = false;
      for (const socket of sockets) socket.resetAndDestroy();
    },
    restore() {
      open = true;
    },
    close: () =>
      new Promise<void>((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => resolve());
      }),
  };
}
