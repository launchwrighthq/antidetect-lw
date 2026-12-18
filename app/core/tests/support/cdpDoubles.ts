// Doubles of the two ends of a CDP bridge: a Chrome behind a real CdpPipe over
// in-memory streams, and a client socket that records what the bridge sends.

import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { CdpPipe, type EngineHost } from "@antidetect/engine-host";
import type { CdpClientSocket } from "../../src/index.ts";

export interface FakeChrome {
  pipe: CdpPipe;
  // Every message the bridge wrote to the pipe, parsed.
  received: Array<Record<string, unknown>>;
  emit(message: Record<string, unknown>): void;
}

// answer returns the reply of one received message, or null for no reply.
export function fakeChrome(
  answer: (message: Record<string, unknown>) => Record<string, unknown> | null = (message) => ({ id: message.id, result: {} }),
): FakeChrome {
  const toEngine = new PassThrough();
  const fromEngine = new PassThrough();
  const received: Array<Record<string, unknown>> = [];
  let buffered = "";
  toEngine.on("data", (chunk: Buffer) => {
    buffered += chunk.toString("utf8");
    for (let end = buffered.indexOf("\0"); end !== -1; end = buffered.indexOf("\0")) {
      const message = JSON.parse(buffered.slice(0, end)) as Record<string, unknown>;
      buffered = buffered.slice(end + 1);
      received.push(message);
      const reply = answer(message);
      if (reply) fromEngine.write(`${JSON.stringify(reply)}\0`);
    }
  });
  return {
    pipe: new CdpPipe({ toEngine, fromEngine }),
    received,
    emit: (message) => fromEngine.write(`${JSON.stringify(message)}\0`),
  };
}

export class FakeClientSocket extends EventEmitter implements CdpClientSocket {
  readyState = 1;
  readonly sent: Array<Record<string, unknown>> = [];
  closedWith: { code?: number; reason?: string } | null = null;

  send(data: string): void {
    this.sent.push(JSON.parse(data) as Record<string, unknown>);
  }

  close(code?: number, reason?: string): void {
    if (this.readyState !== 1) return;
    this.readyState = 3;
    this.closedWith = { code, reason };
    this.emit("close");
  }

  // A text frame from the client.
  frame(message: Record<string, unknown>): void {
    this.emit("message", Buffer.from(JSON.stringify(message)), false);
  }
}

export async function until(check: () => boolean, timeoutMs = 2_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > deadline) throw new Error("the condition did not hold in time");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

// Gives each launch with cdp a fake Chrome pipe, as the real engine host does
// (automation-port 2.3). The pipe closes when the engine exits.
export function withFakeCdp(host: EngineHost, chromes: FakeChrome[] = []): EngineHost {
  return {
    async launch(options) {
      const engine = await host.launch(options);
      if (!options.cdp) return { ...engine, cdp: null };
      const chrome = fakeChrome();
      chromes.push(chrome);
      void engine.exited.then(() => chrome.pipe.close());
      return { ...engine, cdp: chrome.pipe };
    },
  };
}
