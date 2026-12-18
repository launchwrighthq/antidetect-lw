import { afterEach, beforeEach, describe, expect, it } from "vitest";
import net from "node:net";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connectIpcClient } from "../src/ipcClient.ts";

// An engine that accepts the connection and never answers, as an engine whose
// navigate waits on a page that never commits.
describe("connectIpcClient with an engine that never answers", () => {
  let dir: string;
  let server: net.Server;
  let socketPath: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "ipc-client-"));
    socketPath = join(dir, "engine.sock");
    server = net.createServer((socket) => socket.resume());
    await new Promise<void>((resolve) => server.listen(socketPath, resolve));
  });

  afterEach(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(dir, { recursive: true, force: true });
  });

  it("rejects a pending call when the session closes the client", async () => {
    const client = await connectIpcClient(socketPath);
    const navigate = expect(client.call("navigate", { url: "https://example.com/" })).rejects.toThrow(
      /engine client closed/,
    );
    await client.close();
    await navigate;
  });

  it("rejects a call made after close", async () => {
    const client = await connectIpcClient(socketPath);
    await client.close();
    await expect(client.call("snapshot", {})).rejects.toThrow(/engine client is closed/);
  });
});
