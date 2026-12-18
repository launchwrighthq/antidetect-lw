// setDesktopPresence and --antidetect-off-desktop of agent-display spec 2.3 on
// the fake engine: the class and the child process.

import { spawn, type ChildProcess } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { OFF_DESKTOP_SWITCH, UNKNOWN_METHOD_CODE } from "@antidetect/contracts";
import { connectEngineClient, fakeDesktopPresence } from "../src/client.ts";
import { NO_DESKTOP_PRESENCE_SWITCH } from "../src/desktopPresence.ts";
import { FakeEngine } from "../src/fakeEngine.ts";
import { sampleDesktopConfig } from "../src/sampleDeviceConfig.ts";
import { launchedOn } from "./support/engine.ts";

const MAIN = fileURLToPath(new URL("../src/main.ts", import.meta.url));
const TSX = fileURLToPath(new URL("../node_modules/.bin/tsx", import.meta.url));

describe("FakeEngine desktop presence", () => {
  it("starts on the desktop, moves off and back, and records each call", () => {
    const engine = launchedOn("https://example.com/");
    expect(engine.desktopPresence()).toEqual({ startedOn: true, onDesktop: true, calls: [] });
    expect(engine.setDesktopPresence({ onDesktop: false })).toEqual({ onDesktop: false });
    expect(engine.desktopPresence().onDesktop).toBe(false);
    expect(engine.setDesktopPresence({ onDesktop: true })).toEqual({ onDesktop: true });
    expect(engine.desktopPresence()).toEqual({ startedOn: true, onDesktop: true, calls: [false, true] });
  });

  it("keeps the page and the window bounds through a move", () => {
    const engine = launchedOn("https://example.com/");
    const before = [engine.listTabs(), engine.getWindowBounds()];
    engine.setDesktopPresence({ onDesktop: false });
    expect([engine.listTabs(), engine.getWindowBounds()]).toEqual(before);
  });

  it("starts off the desktop with offDesktop, and a new session keeps the state", () => {
    const engine = launchedOn("", { offDesktop: true });
    expect(engine.desktopPresence()).toEqual({ startedOn: false, onDesktop: false, calls: [] });
    engine.launch({ deviceConfig: sampleDesktopConfig(), proxy: null, userDataDir: "/tmp/p1" });
    expect(engine.desktopPresence().onDesktop).toBe(false);
  });

  it("refuses a call before launch and an onDesktop that is not a boolean", () => {
    expect(() => new FakeEngine().setDesktopPresence({ onDesktop: false })).toThrow(expect.objectContaining({ code: "not_launched" }));
    const engine = launchedOn("");
    expect(() => engine.setDesktopPresence({ onDesktop: "no" as never })).toThrow(expect.objectContaining({ code: "invalid_params" }));
    expect(engine.desktopPresence().calls).toEqual([]);
  });

  it("acts as an older engine without the method: unknown_method, and the off switch has no effect", () => {
    const engine = launchedOn("", { withoutDesktopPresence: true, offDesktop: true });
    expect(() => engine.setDesktopPresence({ onDesktop: false })).toThrow(expect.objectContaining({ code: UNKNOWN_METHOD_CODE }));
    expect(engine.desktopPresence()).toEqual({ startedOn: true, onDesktop: true, calls: [] });
  });
});

describe("fake engine process", () => {
  let dir: string;
  const children: ChildProcess[] = [];

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "fake-engine-presence-"));
  });

  afterEach(async () => {
    for (const child of children.splice(0)) child.kill("SIGTERM");
    await rm(dir, { recursive: true, force: true });
  });

  async function startFakeEngine(switches: string[]): Promise<string> {
    const socketPath = join(dir, "engine.sock");
    const child = spawn(TSX, [MAIN, "--socket", socketPath, ...switches], { stdio: ["ignore", "pipe", "inherit"] });
    children.push(child);
    await new Promise<void>((resolve, reject) => {
      child.stdout?.on("data", (chunk: Buffer) => {
        if (chunk.toString().includes("listening")) resolve();
      });
      child.on("exit", (code) => reject(new Error(`fake engine exited with ${code}`)));
    });
    return socketPath;
  }

  async function moveOverSocket(socketPath: string, onDesktop: boolean): Promise<unknown> {
    const client = await connectEngineClient(socketPath);
    try {
      await client.call("launch", { deviceConfig: sampleDesktopConfig(), proxy: null, userDataDir: join(dir, "profile") });
      return await client.call("setDesktopPresence", { onDesktop });
    } finally {
      await client.close();
    }
  }

  it("takes the off switch from the command line and the method over the socket", async () => {
    const socketPath = await startFakeEngine([OFF_DESKTOP_SWITCH]);
    expect(await fakeDesktopPresence(socketPath)).toEqual({ startedOn: false, onDesktop: false, calls: [] });
    expect(await moveOverSocket(socketPath, true)).toEqual({ onDesktop: true });
    expect(await fakeDesktopPresence(socketPath)).toEqual({ startedOn: false, onDesktop: true, calls: [true] });
  }, 30_000);

  it("answers unknown_method with the older-engine switch", async () => {
    const socketPath = await startFakeEngine([NO_DESKTOP_PRESENCE_SWITCH]);
    await expect(moveOverSocket(socketPath, false)).rejects.toMatchObject({ code: UNKNOWN_METHOD_CODE });
  }, 30_000);
});
