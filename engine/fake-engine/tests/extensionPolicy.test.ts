// The extension policy switch and setExtensionPolicy of extension-settings
// spec 2.2, 2.3 and 3.2 on the fake engine: the class and the child process.

import { spawn, type ChildProcess } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ENGINE_METHODS, EXTENSION_POLICY_SWITCH, UNKNOWN_METHOD_CODE } from "@antidetect/contracts";
import { connectEngineClient, fakeExtensionPolicy } from "../src/client.ts";
import { NO_EXTENSION_POLICY_SWITCH } from "../src/extensionPolicy.ts";
import { FakeEngine } from "../src/fakeEngine.ts";

const MAIN = fileURLToPath(new URL("../src/main.ts", import.meta.url));
const TSX = fileURLToPath(new URL("../node_modules/.bin/tsx", import.meta.url));
const AUTHENTICATOR = "bhghoamapcdpbohphigoooaddinpkbai";
const OTHER = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

let dir: string;
const children: ChildProcess[] = [];

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "fake-engine-policy-"));
});

afterEach(async () => {
  for (const child of children.splice(0)) child.kill("SIGTERM");
  await rm(dir, { recursive: true, force: true });
});

async function policyFile(content: string): Promise<string> {
  const path = join(dir, "extension-policy.json");
  await writeFile(path, content);
  return path;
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

describe("setExtensionPolicy in the contract", () => {
  it("is an engine method", () => {
    expect(ENGINE_METHODS).toContain("setExtensionPolicy");
  });
});

describe("FakeEngine extension policy", () => {
  it("reads the switch file and skips a bad id", async () => {
    const path = await policyFile(JSON.stringify({ [AUTHENTICATOR]: { disableInstallHelp: true }, "not-an-id": { a: 1 } }));
    const engine = new FakeEngine({ extensionPolicyPath: path });
    expect(engine.extensionPolicy.record()).toEqual({
      switchPath: path,
      launchPolicy: { [AUTHENTICATOR]: { disableInstallHelp: true } },
      calls: [],
      policy: { [AUTHENTICATOR]: { disableInstallHelp: true } },
    });
  });

  it("starts with an empty bundle for a file that does not parse", async () => {
    const path = await policyFile("{ not json");
    const engine = new FakeEngine({ extensionPolicyPath: path });
    expect(engine.extensionPolicy.record()).toMatchObject({ switchPath: path, launchPolicy: null, policy: {} });
  });

  it("replaces the whole bundle on each call and records the calls", () => {
    const engine = new FakeEngine();
    engine.extensionPolicy.set({ policy: { [AUTHENTICATOR]: { disableInstallHelp: true } } });
    engine.extensionPolicy.set({ policy: { [OTHER]: { mode: "x" } } });
    expect(engine.extensionPolicy.record()).toEqual({
      switchPath: null,
      launchPolicy: null,
      calls: [{ [AUTHENTICATOR]: { disableInstallHelp: true } }, { [OTHER]: { mode: "x" } }],
      policy: { [OTHER]: { mode: "x" } },
    });
  });

  it("answers unknown_method without the method", () => {
    const engine = new FakeEngine({ withoutExtensionPolicy: true });
    expect(() => engine.extensionPolicy.set({ policy: {} })).toThrow(expect.objectContaining({ code: UNKNOWN_METHOD_CODE }));
  });
});

describe("fake engine process", () => {
  it("takes the switch from the command line and the method over the socket", async () => {
    const path = await policyFile(JSON.stringify({ [AUTHENTICATOR]: { disableInstallHelp: true } }));
    const socket = await startFakeEngine([`${EXTENSION_POLICY_SWITCH}=${path}`]);
    const client = await connectEngineClient(socket);
    try {
      await expect(client.call("setExtensionPolicy", { policy: { [OTHER]: { a: 1 } } })).resolves.toEqual({ ok: true });
    } finally {
      await client.close();
    }
    expect(await fakeExtensionPolicy(socket)).toEqual({
      switchPath: path,
      launchPolicy: { [AUTHENTICATOR]: { disableInstallHelp: true } },
      calls: [{ [OTHER]: { a: 1 } }],
      policy: { [OTHER]: { a: 1 } },
    });
  }, 30_000);

  it("answers unknown_method with the test switch", async () => {
    const socket = await startFakeEngine([NO_EXTENSION_POLICY_SWITCH]);
    const client = await connectEngineClient(socket);
    try {
      await expect(client.call("setExtensionPolicy", { policy: {} })).rejects.toMatchObject({ code: UNKNOWN_METHOD_CODE });
    } finally {
      await client.close();
    }
  }, 30_000);
});
