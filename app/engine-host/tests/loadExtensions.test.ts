import { afterEach, beforeEach, describe, expect, it } from "vitest";
import net from "node:net";
import { generateKeyPairSync } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  FAIL_EXTENSION_LOAD_SWITCH,
  FakeEngine,
  NO_LOAD_EXTENSIONS_SWITCH,
  createEngineServer,
  fakeLoadedExtensions,
  makeHandlers,
  readExtensionId,
  sampleDesktopConfig,
  type FakeEngineOptions,
} from "@antidetect/fake-engine";
import { createEngineHost, type EngineProcess } from "../src/engineHost.ts";
import { EngineCallError } from "../src/errors.ts";
import { connectIpcClient, type EngineClient } from "../src/ipcClient.ts";
import { isUnknownMethod, LOAD_EXTENSIONS_TIMEOUT_MS, loadExtensions } from "../src/loadExtensions.ts";

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "antidetect-load-ext-"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function keyedExtension(name: string): Promise<{ folder: string; id: string }> {
  const der = generateKeyPairSync("rsa", { modulusLength: 2048 }).publicKey.export({ format: "der", type: "spki" });
  const folder = join(dir, "extensions", name, "1.0.0");
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, "manifest.json"), JSON.stringify({ manifest_version: 3, name, version: "1.0.0", key: der.toString("base64") }));
  return { folder, id: readExtensionId(folder) };
}

describe("loadExtensions against the fake engine over a socket (D6)", () => {
  let server: net.Server | undefined;
  let client: EngineClient | undefined;

  afterEach(async () => {
    await client?.close();
    client = undefined;
    const closing = server;
    server = undefined;
    if (closing) await new Promise<void>((resolve) => closing.close(() => resolve()));
  });

  async function connect(options: FakeEngineOptions = {}): Promise<{ engine: FakeEngine; client: EngineClient }> {
    const socketPath = join(dir, "engine.sock");
    const engine = new FakeEngine(options);
    server = await createEngineServer(makeHandlers(engine), socketPath);
    client = await connectIpcClient(socketPath);
    await client.call("launch", { deviceConfig: sampleDesktopConfig(), proxy: null, userDataDir: join(dir, "profile") });
    return { engine, client };
  }

  it("has a 30 second default deadline", () => {
    expect(LOAD_EXTENSIONS_TIMEOUT_MS).toBe(30_000);
  });

  it("answers loaded and failed, and the fake engine lists the loaded id", async () => {
    const wallet = await keyedExtension("wallet");
    const missing = join(dir, "extensions", "missing", "1.0.0");
    const { engine, client: connected } = await connect();
    const result = await loadExtensions(connected, [wallet.folder, missing]);
    expect(result.loaded).toEqual([{ id: wallet.id, folder: wallet.folder }]);
    expect(result.failed.map((failure) => failure.folder)).toEqual([missing]);
    expect(engine.loadedExtensions()).toEqual([{ id: wallet.id, folder: wallet.folder }]);
  });

  it("rejects with unknown_method from an old engine, which isUnknownMethod reads", async () => {
    const wallet = await keyedExtension("wallet");
    const { client: connected } = await connect({ withoutLoadExtensions: true });
    const error: unknown = await loadExtensions(connected, [wallet.folder]).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(EngineCallError);
    expect((error as EngineCallError).code).toBe("unknown_method");
    expect(isUnknownMethod(error)).toBe(true);
  });

  it("does not read another failure as an unknown method", () => {
    expect(isUnknownMethod(new EngineCallError("not_launched", "launch first"))).toBe(false);
    expect(isUnknownMethod(new Error("unknown_method"))).toBe(false);
  });

  it("answers failed for each folder of a failing engine", async () => {
    const wallet = await keyedExtension("wallet");
    const { client: connected } = await connect({ failExtensionLoads: true });
    const result = await loadExtensions(connected, [wallet.folder]);
    expect(result.loaded).toEqual([]);
    expect(result.failed).toEqual([{ folder: wallet.folder, message: `the fake engine refuses ${wallet.folder}` }]);
  });
});

describe("loadExtensions with an engine that never answers", () => {
  let server: net.Server;
  let socketPath: string;

  beforeEach(async () => {
    socketPath = join(dir, "silent.sock");
    server = net.createServer((socket) => socket.resume());
    await new Promise<void>((resolve) => server.listen(socketPath, resolve));
  });

  afterEach(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("rejects with timeout at the deadline", async () => {
    const client = await connectIpcClient(socketPath);
    const error: unknown = await loadExtensions(client, ["/x/a/1.0.0"], { timeoutMs: 40 }).catch((caught: unknown) => caught);
    await client.close();
    expect(error).toBeInstanceOf(EngineCallError);
    expect((error as EngineCallError).code).toBe("timeout");
    expect((error as EngineCallError).message).toContain("40 ms");
    expect(isUnknownMethod(error)).toBe(false);
  });
});

// The path a core test takes: the host spawns the fake engine process, and the
// engineArgs of the host choose the variant.
describe("EngineHost passes the fake engine test switches", () => {
  let proc: EngineProcess | undefined;

  afterEach(async () => {
    if (proc) await proc.close();
    proc = undefined;
  });

  async function launch(engineArgs: string[], extensions: string[] = []): Promise<{ proc: EngineProcess; socketPath: string }> {
    const socketPath = join(dir, "engine.sock");
    const host = createEngineHost({ startupTimeoutMs: 20_000, engineArgs });
    proc = await host.launch({
      deviceConfig: sampleDesktopConfig(),
      proxy: null,
      userDataDir: join(dir, "profile"),
      socketPath,
      googleServices: false,
      hideExtensions: true,
      window: { title: "test", color: "#2563EB", size: null, linuxClass: null },
      extensions,
    });
    return { proc, socketPath };
  }

  it("loads into the spawned engine, which keeps the launch folder too", { timeout: 25_000 }, async () => {
    const wallet = await keyedExtension("wallet");
    const blocker = await keyedExtension("blocker");
    const started = await launch(["--no-sandbox"], [wallet.folder]);
    const result = await loadExtensions(started.proc.client, [wallet.folder, blocker.folder]);
    expect(result.loaded.map((extension) => extension.id)).toEqual([wallet.id, blocker.id]);
    expect((await fakeLoadedExtensions(started.socketPath)).map((extension) => extension.id)).toEqual([wallet.id, blocker.id]);
  });

  it("starts an old engine with the no-load-extensions switch", { timeout: 25_000 }, async () => {
    const wallet = await keyedExtension("wallet");
    const started = await launch([NO_LOAD_EXTENSIONS_SWITCH]);
    const error: unknown = await loadExtensions(started.proc.client, [wallet.folder]).catch((caught: unknown) => caught);
    expect(isUnknownMethod(error)).toBe(true);
  });

  it("starts a failing engine with the fail-extension-load switch", { timeout: 25_000 }, async () => {
    const wallet = await keyedExtension("wallet");
    const started = await launch([FAIL_EXTENSION_LOAD_SWITCH]);
    const result = await loadExtensions(started.proc.client, [wallet.folder]);
    expect(result.failed.map((failure) => failure.folder)).toEqual([wallet.folder]);
  });
});
