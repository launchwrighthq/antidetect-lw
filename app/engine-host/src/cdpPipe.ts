// The DevTools pipe of a CDP launch (automation-port spec 2.3). Chrome reads
// commands on fd 3 and writes replies and events on fd 4, one JSON message per
// NUL byte. A message is decoded only when its NUL arrives, so a UTF-8
// character split across two chunks stays whole.

import type { CdpStreams } from "./processSpawner.ts";

const NUL = 0;

export class CdpPipe {
  readonly closed: Promise<void>;
  private readonly streams: CdpStreams;
  private readonly listeners = new Set<(message: string) => void>();
  private pending: Buffer[] = [];
  private isClosed = false;
  private markClosed: () => void = () => {};
  private failure: Error | null = null;

  constructor(streams: CdpStreams) {
    this.streams = streams;
    this.closed = new Promise<void>((resolve) => (this.markClosed = resolve));
    streams.fromEngine.on("data", (chunk: Buffer | string) => this.receive(chunk));
    streams.fromEngine.on("end", () => this.close());
    streams.fromEngine.on("close", () => this.close());
    streams.fromEngine.on("error", (error: Error) => this.fail(error));
    streams.toEngine.on("error", (error: Error) => this.fail(error));
  }

  send(message: string): void {
    if (this.isClosed) throw new Error("the DevTools pipe is closed");
    this.streams.toEngine.write(`${message}\0`);
  }

  // The stream error that closed the pipe, such as EPIPE, or null.
  get error(): Error | null {
    return this.failure;
  }

  onMessage(listener: (message: string) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  // Closing fd 3 makes Chrome close the browser (CloseBrowserSoon in
  // remote_debugging_server.cc). The host closes it only after the engine exits.
  close(): void {
    if (this.isClosed) return;
    this.isClosed = true;
    this.pending = [];
    this.streams.toEngine.end();
    this.markClosed();
  }

  private fail(error: Error): void {
    this.failure ??= error;
    this.close();
  }

  private receive(chunk: Buffer | string): void {
    if (this.isClosed) return;
    let data = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
    for (let end = data.indexOf(NUL); end !== -1; end = data.indexOf(NUL)) {
      this.pending.push(data.subarray(0, end));
      const message = Buffer.concat(this.pending).toString("utf8");
      this.pending = [];
      data = data.subarray(end + 1);
      for (const listener of this.listeners) listener(message);
      if (this.isClosed) return;
    }
    if (data.length > 0) this.pending.push(data);
  }
}
