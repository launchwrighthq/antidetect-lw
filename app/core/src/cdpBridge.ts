// The CDP bridge of one launch (automation-port spec 2.4, 2.7). Each text frame
// of the client is one message to the DevTools pipe, and each pipe message is
// one text frame back. One client at a time. The core's own calls use ids above
// 2^30, so a reply never reaches the wrong caller. An interceptor (the method
// guard, the input router) can answer a client call so it never reaches Chrome.
// The bridge records the sessions the client attaches; the reset detaches them.

import type { CdpPipe } from "@antidetect/engine-host";
import { resetCdpSession, type ResetFailure } from "./cdpSessionReset.ts";

// Chrome refuses an id that is no int32 ("Message must have integer 'id'
// property", measured on Chromium 158), so the core takes 2^30 + 1 to 2^31 - 1.
export const CORE_ID_FLOOR = 2 ** 30;
const CORE_ID_CEILING = 2 ** 31 - 1;

export interface CdpRequest {
  id: number;
  method: string;
  params?: Record<string, unknown>;
  sessionId?: string;
}

export interface CdpError {
  code: number;
  message: string;
}

export type CdpAnswer = { result: Record<string, unknown> } | { error: CdpError };

export interface CdpReply {
  id: number;
  result?: Record<string, unknown>;
  error?: CdpError;
}

// null passes the request to Chrome unchanged.
export type CdpInterceptor = (request: CdpRequest) => CdpAnswer | Promise<CdpAnswer> | null;

// The part of a ws WebSocket the bridge uses.
export interface CdpClientSocket {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  on(event: "message", listener: (data: Buffer | ArrayBuffer | Buffer[], isBinary: boolean) => void): unknown;
  on(event: "close", listener: () => void): unknown;
}

export interface CdpBridgeOptions {
  interceptors?: readonly CdpInterceptor[];
  // Where a refused reset step goes. The default writes stderr; no token is in it.
  log?: (line: string) => void;
}

const OPEN = 1;
const INVALID_REQUEST = -32600;
const INTERNAL_ERROR = -32603;

interface PipeMessage {
  id?: number;
  method?: string;
  params?: { sessionId?: unknown; targetInfo?: { targetId?: unknown; url?: unknown } };
  result?: Record<string, unknown>;
  error?: CdpError;
}

export class CdpBridge {
  private readonly pipe: CdpPipe;
  private readonly interceptors: readonly CdpInterceptor[];
  private readonly log: (line: string) => void;
  private client: CdpClientSocket | null = null;
  private reset: Promise<void> = Promise.resolve();
  private resetting = false;
  private pipeClosed = false;
  private nextId = CORE_ID_FLOOR + 1;
  private readonly ownCalls = new Map<number, (reply: CdpReply) => void>();
  // The client's sessions by sessionId, with the target each one drives and
  // the target URL at the attach.
  private readonly sessions = new Map<string, { targetId?: string; url?: string }>();

  constructor(pipe: CdpPipe, options: CdpBridgeOptions = {}) {
    this.pipe = pipe;
    this.interceptors = options.interceptors ?? [];
    this.log = options.log ?? ((line) => process.stderr.write(`${line}\n`));
    pipe.onMessage((message) => this.fromPipe(message));
    void pipe.closed.then(() => this.onPipeClosed());
  }

  // True from the upgrade to the close of the client socket.
  get connected(): boolean {
    return this.client !== null;
  }

  // A client holds the endpoint, or the reset after the last one still runs.
  get busy(): boolean {
    return this.client !== null || this.resetting;
  }

  // The DevTools target of a client session, from Target.attachedToTarget.
  targetOf(sessionId: string): string | undefined {
    return this.sessions.get(sessionId)?.targetId;
  }

  // The URL of the target of a client session when it attached.
  urlOf(sessionId: string): string | undefined {
    return this.sessions.get(sessionId)?.url;
  }

  // Resolves when the reset after the last client is done.
  whenReset(): Promise<void> {
    return this.reset;
  }

  // Returns false, with the socket untouched, while the endpoint is busy.
  attach(socket: CdpClientSocket): boolean {
    if (this.busy) return false;
    this.client = socket;
    socket.on("message", (data, isBinary) => this.fromClient(socket, data, isBinary));
    socket.on("close", () => this.detach(socket));
    return true;
  }

  // A call of the core itself on the browser session, or on sessionId.
  call(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<CdpReply> {
    const id = this.nextId;
    this.nextId = id === CORE_ID_CEILING ? CORE_ID_FLOOR + 1 : id + 1;
    return new Promise<CdpReply>((resolve, reject) => {
      this.ownCalls.set(id, resolve);
      try {
        this.pipe.send(JSON.stringify({ id, method, params, ...(sessionId === undefined ? {} : { sessionId }) }));
      } catch (error) {
        this.ownCalls.delete(id);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  // Ends the client connection, for a stop of the profile.
  close(): void {
    this.client?.close(1001, "the profile stopped");
  }

  private fromClient(socket: CdpClientSocket, data: Buffer | ArrayBuffer | Buffer[], isBinary: boolean): void {
    if (this.client !== socket) return;
    const text = isBinary ? null : rawText(data);
    const request = text === null ? null : parseRequest(text);
    if (!request) {
      this.answer(socket, { id: 0 }, { error: { code: INVALID_REQUEST, message: "a CDP message is one JSON text frame with a numeric id and a method" } });
      return;
    }
    if (request.id > CORE_ID_FLOOR) {
      this.answer(socket, request, { error: { code: INVALID_REQUEST, message: `message ids above ${CORE_ID_FLOOR} are reserved for the core` } });
      return;
    }
    const answer = this.intercept(request) ?? this.forward(text as string);
    if (answer === null) return;
    if (!(answer instanceof Promise)) {
      this.answer(socket, request, answer);
      return;
    }
    answer.then(
      (settled) => this.answer(socket, request, settled),
      (error: unknown) =>
        this.answer(socket, request, { error: { code: INTERNAL_ERROR, message: error instanceof Error ? error.message : String(error) } }),
    );
  }

  // A pipe that closed while the frame was in flight answers the client.
  private forward(text: string): CdpAnswer | null {
    try {
      this.pipe.send(text);
      return null;
    } catch (error) {
      return { error: { code: INTERNAL_ERROR, message: error instanceof Error ? error.message : String(error) } };
    }
  }

  private intercept(request: CdpRequest): CdpAnswer | Promise<CdpAnswer> | null {
    for (const interceptor of this.interceptors) {
      const answer = interceptor(request);
      if (answer !== null) return answer;
    }
    return null;
  }

  private answer(socket: CdpClientSocket, request: Pick<CdpRequest, "id" | "sessionId">, answer: CdpAnswer): void {
    if (this.client !== socket || socket.readyState !== OPEN) return;
    socket.send(JSON.stringify({ id: request.id, ...answer, ...(request.sessionId === undefined ? {} : { sessionId: request.sessionId }) }));
  }

  private fromPipe(text: string): void {
    const message = JSON.parse(text) as PipeMessage;
    if (typeof message.id === "number" && message.id > CORE_ID_FLOOR) {
      const resolve = this.ownCalls.get(message.id);
      this.ownCalls.delete(message.id);
      resolve?.({ id: message.id, ...(message.result ? { result: message.result } : {}), ...(message.error ? { error: message.error } : {}) });
      return;
    }
    const client = this.client;
    if (!client) return;
    this.track(message);
    if (client.readyState === OPEN) client.send(text);
  }

  private track(message: PipeMessage): void {
    const sessionId = message.params?.sessionId;
    if (typeof sessionId !== "string") return;
    if (message.method === "Target.attachedToTarget") {
      const targetId = message.params?.targetInfo?.targetId;
      const url = message.params?.targetInfo?.url;
      this.sessions.set(sessionId, {
        ...(typeof targetId === "string" ? { targetId } : {}),
        ...(typeof url === "string" ? { url } : {}),
      });
    } else if (message.method === "Target.detachedFromTarget") {
      this.sessions.delete(sessionId);
    }
  }

  private detach(socket: CdpClientSocket): void {
    if (this.client !== socket) return;
    this.client = null;
    const sessionIds = [...this.sessions.keys()];
    this.sessions.clear();
    // Chrome is gone with the pipe, so no session is left to reset.
    if (this.pipeClosed) return;
    this.resetting = true;
    this.reset = resetCdpSession((method, params) => this.call(method, params), sessionIds)
      .then(
        (failures) => this.logFailures(failures),
        (error: unknown) => this.log(`cdp reset failed: ${error instanceof Error ? error.message : String(error)}`),
      )
      .finally(() => {
        this.resetting = false;
      });
  }

  private logFailures(failures: readonly ResetFailure[]): void {
    for (const failure of failures) this.log(`cdp reset: Chrome refused ${failure.method}: ${failure.message}`);
  }

  // Chrome is gone: no own call gets a reply, and the client goes.
  private onPipeClosed(): void {
    this.pipeClosed = true;
    for (const [id, resolve] of this.ownCalls) resolve({ id, error: { code: INTERNAL_ERROR, message: "the DevTools pipe closed" } });
    this.ownCalls.clear();
    this.client?.close(1001, "the browser closed");
  }
}

function rawText(data: Buffer | ArrayBuffer | Buffer[]): string {
  if (Array.isArray(data)) return Buffer.concat(data).toString("utf8");
  return Buffer.from(data as ArrayBuffer).toString("utf8");
}

function parseRequest(text: string): CdpRequest | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null) return null;
  const { id, method } = value as { id?: unknown; method?: unknown };
  if (typeof id !== "number" || !Number.isInteger(id) || typeof method !== "string") return null;
  return value as CdpRequest;
}
