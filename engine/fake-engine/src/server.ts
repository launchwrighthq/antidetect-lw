// The line-delimited JSON server. It reads one EngineRequest per line from a
// local socket, dispatches to the handlers, and writes one EngineResponse per
// line. The real engine adapter uses the same framing. Requests of one
// connection run at once, so a waiting read blocks no other call.

import net from "node:net";
import { unlink } from "node:fs/promises";
import {
  ENGINE_METHODS,
  IPC_LINE_DELIMITER,
  type EngineHandlers,
  type EngineRequest,
  type EngineResponse,
} from "@antidetect/contracts";
import { EngineRpcError } from "./errors.ts";

const methodSet = new Set<string>(ENGINE_METHODS);

// Extras of the fake engine that ride on its handlers object, so main.ts and
// every test start the server the same way. extraMethods holds requests
// outside ENGINE_METHODS, such as the test-only fakePersonInput.
export const FAKE_SERVER_HOOKS = Symbol("fakeServerHooks");

export interface FakeServerHooks {
  extraMethods: Record<string, (params: unknown) => unknown>;
  connectionClosed(connection: number): void;
}

type ServedHandlers = EngineHandlers & { [FAKE_SERVER_HOOKS]?: FakeServerHooks };

type Handler = (params: unknown, connection: number) => unknown;

function handlerFor(handlers: ServedHandlers, method: string): Handler | undefined {
  if (methodSet.has(method)) return handlers[method as keyof EngineHandlers] as unknown as Handler;
  const extra = handlers[FAKE_SERVER_HOOKS]?.extraMethods;
  return extra !== undefined && Object.hasOwn(extra, method) ? (extra[method] as Handler) : undefined;
}

function isNamedPipe(socketPath: string): boolean {
  return socketPath.startsWith("\\\\.\\pipe\\") || socketPath.startsWith("\\\\?\\pipe\\");
}

async function removeStaleSocket(socketPath: string): Promise<void> {
  if (isNamedPipe(socketPath)) return;
  try {
    await unlink(socketPath);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
  }
}

// A wait can end after its client left; that answer has no reader.
function send(socket: net.Socket, response: EngineResponse): void {
  if (!socket.writable) return;
  socket.write(JSON.stringify(response) + IPC_LINE_DELIMITER);
}

async function dispatch(handlers: ServedHandlers, line: string, socket: net.Socket, connection: number): Promise<void> {
  let request: EngineRequest;
  try {
    request = JSON.parse(line) as EngineRequest;
  } catch {
    send(socket, { id: 0, ok: false, error: { code: "bad_json", message: "could not parse request" } });
    return;
  }
  const id = typeof request.id === "number" ? request.id : 0;
  const handler = handlerFor(handlers, request.method);
  if (handler === undefined) {
    send(socket, { id, ok: false, error: { code: "unknown_method", message: `no method ${request.method}` } });
    return;
  }
  try {
    const result = await handler(request.params, connection);
    send(socket, { id, ok: true, result } as EngineResponse);
  } catch (err) {
    const error =
      err instanceof EngineRpcError
        ? { code: err.code, message: err.message }
        : { code: "internal", message: err instanceof Error ? err.message : "internal error" };
    send(socket, { id, ok: false, error });
  }
}

export async function createEngineServer(handlers: ServedHandlers, socketPath: string): Promise<net.Server> {
  await removeStaleSocket(socketPath);
  let connections = 0;
  const server = net.createServer((socket) => {
    connections += 1;
    const connection = connections;
    socket.on("close", () => handlers[FAKE_SERVER_HOOKS]?.connectionClosed(connection));
    let buffer = "";
    socket.setEncoding("utf8");
    socket.on("data", (chunk: string) => {
      buffer += chunk;
      let index = buffer.indexOf(IPC_LINE_DELIMITER);
      while (index >= 0) {
        const line = buffer.slice(0, index);
        buffer = buffer.slice(index + 1);
        if (line.trim() !== "") void dispatch(handlers, line, socket, connection);
        index = buffer.indexOf(IPC_LINE_DELIMITER);
      }
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(socketPath, () => {
      server.removeListener("error", reject);
      resolve();
    });
  });
  return server;
}
