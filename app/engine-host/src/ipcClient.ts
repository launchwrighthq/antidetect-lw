// The production IPC client. It connects the engine automation socket and speaks
// the engineIpc contract: one EngineRequest per line, one EngineResponse per
// line, matched by id (contracts/src/engine-ipc.md). It is the write and read
// path the core service uses against a real engine, so it lives here, not in the
// fake-engine test package.

import net from "node:net";
import {
  IPC_LINE_DELIMITER,
  type EngineMethod,
  type EngineParams,
  type EngineResponse,
  type EngineResult,
} from "@antidetect/contracts";
import { EngineCallError } from "./errors.ts";

export interface EngineClient {
  call<M extends EngineMethod>(method: M, params: EngineParams<M>): Promise<EngineResult<M>>;
  close(): Promise<void>;
}

interface Pending {
  resolve: (value: unknown) => void;
  reject: (reason: unknown) => void;
}

export async function connectIpcClient(socketPath: string): Promise<EngineClient> {
  const socket = await openSocket(socketPath);
  socket.setEncoding("utf8");

  const pending = new Map<number, Pending>();
  let nextId = 1;
  let buffer = "";
  let closed = false;

  socket.on("data", (chunk: string) => {
    buffer += chunk;
    let index = buffer.indexOf(IPC_LINE_DELIMITER);
    while (index >= 0) {
      const line = buffer.slice(0, index);
      buffer = buffer.slice(index + 1);
      if (line.trim() !== "") handleResponse(line);
      index = buffer.indexOf(IPC_LINE_DELIMITER);
    }
  });

  // A dropped engine must not hang a caller. Reject every waiter with the cause.
  socket.on("error", (error: Error) => rejectAll(error));
  socket.on("close", () => {
    if (!closed) rejectAll(new Error("engine socket closed"));
  });

  function handleResponse(line: string): void {
    const response = JSON.parse(line) as EngineResponse;
    const waiter = pending.get(response.id);
    if (!waiter) return;
    pending.delete(response.id);
    if (response.ok) {
      waiter.resolve(response.result);
    } else {
      waiter.reject(new EngineCallError(response.error.code, response.error.message));
    }
  }

  function rejectAll(reason: Error): void {
    for (const waiter of pending.values()) waiter.reject(reason);
    pending.clear();
  }

  return {
    call<M extends EngineMethod>(method: M, params: EngineParams<M>): Promise<EngineResult<M>> {
      if (closed) return Promise.reject(new Error("engine client is closed"));
      const id = nextId++;
      return new Promise<EngineResult<M>>((resolve, reject) => {
        pending.set(id, { resolve: resolve as (value: unknown) => void, reject });
        socket.write(JSON.stringify({ id, method, params }) + IPC_LINE_DELIMITER);
      });
    },
    close(): Promise<void> {
      closed = true;
      // A call the engine never answered, such as a navigate that never commits,
      // would otherwise hold the profile's MCP queue past a stop and a relaunch.
      rejectAll(new Error("engine client closed before the engine answered"));
      if (socket.destroyed) return Promise.resolve();
      return new Promise<void>((resolve) => socket.end(() => resolve()));
    },
  };
}

function openSocket(socketPath: string): Promise<net.Socket> {
  return new Promise<net.Socket>((resolve, reject) => {
    const candidate = net.createConnection(socketPath);
    candidate.once("connect", () => resolve(candidate));
    candidate.once("error", reject);
  });
}
