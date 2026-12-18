// Wait for the engine automation socket to accept a connection. The engine
// creates the socket after it starts, so the host polls until it answers or the
// timeout passes.

import net from "node:net";

export async function waitForSocket(socketPath: string, timeoutMs: number, pollMs = 50): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      await probe(socketPath);
      return;
    } catch {
      if (Date.now() >= deadline) {
        throw new Error(`engine socket ${socketPath} did not answer within ${timeoutMs} ms`);
      }
      await delay(pollMs);
    }
  }
}

function probe(socketPath: string): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const candidate = net.createConnection(socketPath);
    // The engine takes one client at a time. Resolve only once the probe has
    // closed, or the next connection can reach the engine first and get "busy".
    candidate.once("connect", () => {
      candidate.once("close", () => resolve());
      candidate.end();
    });
    candidate.once("error", (error) => {
      candidate.destroy();
      reject(error);
    });
  });
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
