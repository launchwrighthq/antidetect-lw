import { spawn, type ChildProcess } from "node:child_process";
import { createHash, generateKeyPairSync } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ENGINE_METHODS } from "@antidetect/contracts";
import { connectEngineClient, fakeLoadedExtensions } from "../src/client.ts";
import { FakeEngine } from "../src/fakeEngine.ts";
import { FAIL_EXTENSION_LOAD_SWITCH, NO_LOAD_EXTENSIONS_SWITCH, readExtensionId } from "../src/loadedExtensions.ts";
import { sampleDesktopConfig } from "../src/sampleDeviceConfig.ts";

const MAIN = fileURLToPath(new URL("../src/main.ts", import.meta.url));
const TSX = fileURLToPath(new URL("../node_modules/.bin/tsx", import.meta.url));
const LAUNCH = { deviceConfig: sampleDesktopConfig(), proxy: null, userDataDir: "/tmp/p-load-ext" };

// The Chrome id of the key: 32 hex digits of the SHA-256 of the DER, as a to p.
function chromeId(der: Buffer): string {
  const hex = createHash("sha256").update(der).digest("hex").slice(0, 32);
  return [...hex].map((digit) => "abcdefghijklmnop"[Number.parseInt(digit, 16)]).join("");
}

let dir: string;
const children: ChildProcess[] = [];

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "fake-engine-load-"));
});

afterEach(async () => {
  for (const child of children.splice(0)) child.kill("SIGTERM");
  await rm(dir, { recursive: true, force: true });
});

async function writeExtension(name: string, manifest: Record<string, unknown> | null): Promise<string> {
  const folder = join(dir, name, "1.0.0");
  await mkdir(folder, { recursive: true });
  if (manifest !== null) await writeFile(join(folder, "manifest.json"), JSON.stringify(manifest));
  return folder;
}

async function keyedExtension(name: string): Promise<{ folder: string; id: string }> {
  const der = generateKeyPairSync("rsa", { modulusLength: 2048 }).publicKey.export({ format: "der", type: "spki" });
  const folder = await writeExtension(name, { manifest_version: 3, name, version: "1.0.0", key: der.toString("base64") });
  return { folder, id: chromeId(der) };
}

function launched(options: ConstructorParameters<typeof FakeEngine>[0] = {}): FakeEngine {
  const engine = new FakeEngine(options);
  engine.launch(LAUNCH);
  return engine;
}

async function startFakeEngine(switches: string[]): Promise<string> {
  const socketPath = join(dir, "engine.sock");
  const child = spawn(TSX, [MAIN, "--socket", socketPath, ...switches], { stdio: ["ignore", "pipe", "pipe"] });
  children.push(child);
  await new Promise<void>((resolve, reject) => {
    let stderr = "";
    child.stderr?.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
    child.stdout?.on("data", (chunk: Buffer) => {
      if (chunk.toString().includes("listening")) resolve();
    });
    child.on("exit", (code) => reject(new Error(`fake engine exited with ${code}: ${stderr}`)));
  });
  return socketPath;
}

describe("loadExtensions in the contract (D6)", () => {
  it("is an engine method", () => {
    expect(ENGINE_METHODS).toContain("loadExtensions");
  });
});

describe("FakeEngine loadExtensions (D6)", () => {
  it("derives the id from the manifest key and lists it in the read-out", async () => {
    const wallet = await keyedExtension("wallet");
    const engine = launched();
    expect(engine.loadExtensionFolders({ folders: [wallet.folder] })).toEqual({
      loaded: [{ id: wallet.id, folder: wallet.folder }],
      failed: [],
    });
    expect(wallet.id).toMatch(/^[a-p]{32}$/);
    expect(engine.loadedExtensions()).toEqual([{ id: wallet.id, folder: wallet.folder }]);
  });

  it("answers failed for a folder with no manifest and still loads the others", async () => {
    const empty = await writeExtension("empty", null);
    const wallet = await keyedExtension("wallet");
    const engine = launched();
    const result = engine.loadExtensionFolders({ folders: [empty, wallet.folder] });
    expect(result.loaded).toEqual([{ id: wallet.id, folder: wallet.folder }]);
    expect(result.failed).toHaveLength(1);
    expect(result.failed[0]!.folder).toBe(empty);
    expect(result.failed[0]!.message).toContain(empty);
    expect(engine.loadedExtensions().map((extension) => extension.id)).toEqual([wallet.id]);
  });

  it("answers failed for a manifest that is not a JSON object or has a wrong key", async () => {
    const list = await writeExtension("list", null);
    await writeFile(join(list, "manifest.json"), "[]");
    const numberKey = await writeExtension("number-key", { name: "n", key: 7 });
    const result = launched().loadExtensionFolders({ folders: [list, numberKey] });
    expect(result.loaded).toEqual([]);
    expect(result.failed.map((failure) => failure.folder)).toEqual([list, numberKey]);
  });

  it("counts a folder of --load-extension as loaded, with one entry in the read-out", async () => {
    const wallet = await keyedExtension("wallet");
    const engine = launched({ loadExtensions: [wallet.folder] });
    expect(engine.loadedExtensions()).toEqual([{ id: wallet.id, folder: wallet.folder }]);
    expect(engine.loadExtensionFolders({ folders: [wallet.folder] }).loaded).toEqual([{ id: wallet.id, folder: wallet.folder }]);
    expect(engine.loadedExtensions()).toHaveLength(1);
  });

  it("counts a folder of an earlier call as loaded", async () => {
    const wallet = await keyedExtension("wallet");
    const blocker = await keyedExtension("blocker");
    const engine = launched();
    engine.loadExtensionFolders({ folders: [wallet.folder] });
    const second = engine.loadExtensionFolders({ folders: [wallet.folder, blocker.folder] });
    expect(second.loaded.map((extension) => extension.id)).toEqual([wallet.id, blocker.id]);
    expect(engine.loadedExtensions().map((extension) => extension.id)).toEqual([wallet.id, blocker.id]);
  });

  it("gives a folder with no key the id of its path", async () => {
    const folder = await writeExtension("unkeyed", { manifest_version: 3, name: "u", version: "1.0.0" });
    expect(readExtensionId(folder)).toBe(chromeId(Buffer.from(folder, "utf8")));
  });

  it("keeps a launch folder with no manifest out of the read-out", () => {
    expect(launched({ loadExtensions: ["/data/extensions/a/1.0.0"] }).loadedExtensions()).toEqual([]);
  });

  it("refuses the call before launch and a folders value that is no list", async () => {
    const engine = new FakeEngine();
    expect(() => engine.loadExtensionFolders({ folders: [] })).toThrow(expect.objectContaining({ code: "not_launched" }));
    engine.launch(LAUNCH);
    expect(() => engine.loadExtensionFolders({ folders: "x" as unknown as string[] })).toThrow(
      expect.objectContaining({ code: "invalid_params" }),
    );
  });

  it("answers unknown_method as an old engine with withoutLoadExtensions", async () => {
    const wallet = await keyedExtension("wallet");
    const engine = launched({ withoutLoadExtensions: true });
    expect(() => engine.loadExtensionFolders({ folders: [wallet.folder] })).toThrow(
      expect.objectContaining({ code: "unknown_method", message: "unknown method loadExtensions" }),
    );
    expect(engine.loadedExtensions()).toEqual([]);
  });

  it("fails every later folder with failExtensionLoads and keeps the launch folders", async () => {
    const wallet = await keyedExtension("wallet");
    const blocker = await keyedExtension("blocker");
    const engine = launched({ loadExtensions: [wallet.folder], failExtensionLoads: true });
    const result = engine.loadExtensionFolders({ folders: [wallet.folder, blocker.folder] });
    expect(result.loaded).toEqual([{ id: wallet.id, folder: wallet.folder }]);
    expect(result.failed).toEqual([{ folder: blocker.folder, message: `the fake engine refuses ${blocker.folder}` }]);
    expect(engine.loadedExtensions().map((extension) => extension.id)).toEqual([wallet.id]);
  });
});

describe("loadExtensions of the fake engine process (D6)", () => {
  it("loads over the socket and answers the read-out on a second connection", async () => {
    const wallet = await keyedExtension("wallet");
    const blocker = await keyedExtension("blocker");
    const socketPath = await startFakeEngine([`--load-extension=${wallet.folder}`]);
    const client = await connectEngineClient(socketPath);
    await client.call("launch", LAUNCH);
    const result = await client.call("loadExtensions", { folders: [blocker.folder, join(dir, "missing")] });
    expect(result.loaded).toEqual([{ id: blocker.id, folder: blocker.folder }]);
    expect(result.failed.map((failure) => failure.folder)).toEqual([join(dir, "missing")]);
    expect(await fakeLoadedExtensions(socketPath)).toEqual([
      { id: wallet.id, folder: wallet.folder },
      { id: blocker.id, folder: blocker.folder },
    ]);
    await client.close();
  }, 30_000);

  it(`answers unknown_method with ${NO_LOAD_EXTENSIONS_SWITCH}`, async () => {
    const wallet = await keyedExtension("wallet");
    const socketPath = await startFakeEngine([NO_LOAD_EXTENSIONS_SWITCH]);
    const client = await connectEngineClient(socketPath);
    await client.call("launch", LAUNCH);
    await expect(client.call("loadExtensions", { folders: [wallet.folder] })).rejects.toMatchObject({ code: "unknown_method" });
    expect((await client.call("listTabs", {})).tabs).toHaveLength(1);
    await client.close();
  }, 30_000);

  it(`answers failed for each folder with ${FAIL_EXTENSION_LOAD_SWITCH}`, async () => {
    const wallet = await keyedExtension("wallet");
    const socketPath = await startFakeEngine([FAIL_EXTENSION_LOAD_SWITCH]);
    const client = await connectEngineClient(socketPath);
    await client.call("launch", LAUNCH);
    const result = await client.call("loadExtensions", { folders: [wallet.folder] });
    expect(result).toEqual({ loaded: [], failed: [{ folder: wallet.folder, message: `the fake engine refuses ${wallet.folder}` }] });
    expect(await fakeLoadedExtensions(socketPath)).toEqual([]);
    await client.close();
  }, 30_000);
});
