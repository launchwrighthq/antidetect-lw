import { afterEach, beforeEach, describe, expect, it } from "vitest";
import net from "node:net";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FakeEngine, makeHandlers } from "../src/fakeEngine.ts";
import { createEngineServer } from "../src/server.ts";
import { connectEngineClient } from "../src/client.ts";
import { sampleDesktopConfig } from "../src/sampleDeviceConfig.ts";

describe("engine socket", () => {
  let dir: string;
  let socketPath: string;
  let server: net.Server;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-fake-"));
    socketPath = join(dir, "engine.sock");
    server = await createEngineServer(makeHandlers(new FakeEngine()), socketPath);
  });

  afterEach(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(dir, { recursive: true, force: true });
  });

  it("drives the engine over line-delimited JSON", async () => {
    const client = await connectEngineClient(socketPath);
    const launched = await client.call("launch", {
      deviceConfig: sampleDesktopConfig(),
      proxy: null,
      userDataDir: "/tmp/socket-profile",
    });
    expect(launched.sessionId).toMatch(/^fake-session-/);

    await client.call("navigate", { url: "https://example.com/login" });
    const snapshot = await client.call("snapshot", {});
    expect(snapshot.title).toBe("example.com/login");

    const clicked = await client.call("click", { ref: "e3", humanInput: true });
    expect(clicked.ok).toBe(true);

    const fingerprint = await client.call("readFingerprint", {});
    expect(fingerprint.timezone).toBe("America/New_York");

    await client.close();
  });

  it("returns an error response for an action on an unknown ref", async () => {
    const client = await connectEngineClient(socketPath);
    await client.call("launch", {
      deviceConfig: sampleDesktopConfig(),
      proxy: null,
      userDataDir: "/tmp/socket-profile",
    });
    await client.call("navigate", { url: "https://example.com" });
    await expect(client.call("click", { ref: "missing", humanInput: true })).rejects.toThrowError(/no element missing/);
    await client.close();
  });
});

describe("engine socket waits", () => {
  let dir: string;
  let socketPath: string;
  let server: net.Server;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-fake-"));
    socketPath = join(dir, "engine.sock");
    server = await createEngineServer(makeHandlers(new FakeEngine()), socketPath);
  });

  afterEach(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(dir, { recursive: true, force: true });
  });

  it("answers other calls while a wait is open, and a timeout carries its code", async () => {
    const client = await connectEngineClient(socketPath);
    await client.call("launch", { deviceConfig: sampleDesktopConfig(), proxy: null, userDataDir: "/tmp/socket-profile" });
    await client.call("navigate", { url: "https://example.com/form" });
    const waiting = client.call("waitForLoadState", { state: "load", minNavigationCount: 2, timeoutMs: 2000 });
    await client.call("click", { ref: "e14", humanInput: true });
    await expect(waiting).resolves.toMatchObject({ navigationCount: 2, url: "https://example.com/done" });
    const { waitId } = await client.call("armResponseWait", { url: "*/never" });
    await expect(client.call("responseWaitOutcome", { waitId, waitMs: 20 })).rejects.toMatchObject({ code: "timeout" });
    await expect(client.call("evaluate", { script: "1", frameId: "f99" })).rejects.toMatchObject({ code: "no_such_frame" });
    await client.close();
  });
});
