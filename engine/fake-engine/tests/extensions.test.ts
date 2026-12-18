import { spawn, type ChildProcess } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { connectEngineClient } from "../src/client.ts";
import { FakeEngine } from "../src/fakeEngine.ts";
import { sampleDesktopConfig } from "../src/sampleDeviceConfig.ts";

const MAIN = fileURLToPath(new URL("../src/main.ts", import.meta.url));
const TSX = fileURLToPath(new URL("../node_modules/.bin/tsx", import.meta.url));
const LAUNCH = { deviceConfig: sampleDesktopConfig(), proxy: null, userDataDir: "/tmp/p-ext" };

const children: ChildProcess[] = [];
const dirs: string[] = [];

afterEach(async () => {
  for (const child of children.splice(0)) child.kill("SIGTERM");
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

// Starts main.ts with the switches and resolves once it listens.
async function startFakeEngine(switches: string[]): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "fake-engine-ext-"));
  dirs.push(dir);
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

describe("extension switches of the fake engine process (R12)", () => {
  it("echoes the ids of --antidetect-remove-extension-data in the launch result", async () => {
    const ids = ["aaaabbbbccccddddeeeeffffgggghhhh", "ppppoooonnnnmmmmllllkkkkjjjjiiii"];
    const socketPath = await startFakeEngine([
      "--load-extension=/data/extensions/a/1.0.0,/data/extensions/p/2.1.0",
      `--antidetect-remove-extension-data=${ids.join(",")}`,
    ]);
    const client = await connectEngineClient(socketPath);
    const launched = await client.call("launch", LAUNCH);
    await client.close();
    expect(launched.removedExtensionData).toEqual(ids);
  }, 30_000);

  it("leaves removedExtensionData out without the switch", async () => {
    const socketPath = await startFakeEngine(["--load-extension=/data/extensions/a/1.0.0"]);
    const client = await connectEngineClient(socketPath);
    const launched = await client.call("launch", LAUNCH);
    await client.close();
    expect(launched).not.toHaveProperty("removedExtensionData");
  }, 30_000);
});

describe("FakeEngine extension options", () => {
  it("keeps the --load-extension folders and echoes the remove list at each launch", () => {
    const engine = new FakeEngine({ loadExtensions: ["/x/a/1"], removeExtensionData: ["aaaabbbbccccddddeeeeffffgggghhhh"] });
    expect(engine.loadExtensions).toEqual(["/x/a/1"]);
    expect(engine.launch(LAUNCH).removedExtensionData).toEqual(["aaaabbbbccccddddeeeeffffgggghhhh"]);
  });
});
