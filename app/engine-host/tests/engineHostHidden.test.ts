import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sampleDesktopConfig } from "@antidetect/fake-engine";
import { createEngineHost, type EngineLaunchOptions } from "../src/engineHost.ts";
import { EngineCallError, HiddenDisplayFailedError, HiddenDisplayUnavailableError } from "../src/errors.ts";
import type { HiddenDisplay, HiddenScreen } from "../src/hiddenDisplay.ts";
import { startHiddenDisplay } from "../src/hiddenDisplay.ts";
import type { EngineClient } from "../src/ipcClient.ts";
import { commandStdio, type EngineExit, type ProcessSpawner } from "../src/processSpawner.ts";
import { fakeCompositorStarts, fakeHiddenHost, fakeSpawner, isCompositor } from "./fakeProcesses.ts";

const SCREEN: HiddenScreen = { width: 1920, height: 1080 };
const WAYLAND = "/run/user/1000/antidetect-hidden-t1";

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "antidetect-hidden-host-"));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

// enginePath null runs the fake engine.
function launchOptions(display: HiddenScreen | null = SCREEN, enginePath: string | null = "/opt/engine/chrome"): EngineLaunchOptions {
  return {
    ...(enginePath ? { enginePath } : {}),
    deviceConfig: sampleDesktopConfig(),
    proxy: null,
    userDataDir: join(dir, "profile"),
    socketPath: join(dir, "engine.sock"),
    googleServices: true,
    hideExtensions: false,
    window: { title: "test", color: "#2563EB", size: null, linuxClass: null },
    ...(display ? { display } : {}),
  };
}

// A compositor double: exitCompositor ends it as a crash would, stop ends it
// as a stop does. The order log shows what started and stopped when.
function displayDouble(order: string[] = []) {
  let exitCompositor: (exit: EngineExit) => void = () => {};
  const exited = new Promise<EngineExit>((resolve) => (exitCompositor = resolve));
  const state = { stops: 0, starts: [] as { screen: HiddenScreen; runParent: string }[] };
  const start = async (screen: HiddenScreen, runParent: string): Promise<HiddenDisplay> => {
    state.starts.push({ screen, runParent });
    order.push("compositor");
    return {
      waylandDisplay: WAYLAND,
      busAddress: "unix:path=/run/user/1000/antidetect-lw/hidden-t1/bus",
      software: false,
      exited,
      stop: async () => {
        state.stops += 1;
        order.push("compositor stop");
        exitCompositor({ code: null, signal: "SIGTERM" });
      },
    };
  };
  return { state, start, exitCompositor: (exit: EngineExit) => exitCompositor(exit) };
}

// An engine double that exits on SIGTERM, or at once when exitAtOnce is set.
function engineSpawner(order: string[] = [], exitAtOnce = false) {
  const spawned = fakeSpawner(() => {
    order.push("engine");
  });
  const spawner: ProcessSpawner = {
    spawn(command) {
      const child = spawned.spawner.spawn(command);
      if (exitAtOnce) spawned.children.at(-1)!.finish({ code: 21, signal: null });
      return child;
    },
  };
  return { spawner, children: spawned.children };
}

describe("EngineHost hidden launch (R2, R4)", () => {
  it("starts the compositor first, then the engine on its socket", async () => {
    const order: string[] = [];
    const display = displayDouble(order);
    const engine = engineSpawner(order);
    const host = createEngineHost({
      engineArgs: ["--ozone-platform=x11", "--password-store=basic"],
      spawner: engine.spawner,
      endpointGraceMs: 50,
      startHiddenDisplay: display.start,
    });
    const proc = await host.launch(launchOptions());
    expect(order).toEqual(["compositor", "engine"]);
    expect(display.state.starts).toEqual([{ screen: SCREEN, runParent: dir }]);
    const command = engine.children[0]!.command;
    expect(command.env!.WAYLAND_DISPLAY).toBe(WAYLAND);
    expect(command.unsetEnv).toContain("DISPLAY");
    expect(command.args.filter((arg) => arg.startsWith("--ozone-platform="))).toEqual(["--ozone-platform=wayland"]);
    expect(command.args).not.toContain("--disable-gpu");
    await proc.close();
  });

  it("runs the compositor and engine in software on a host with no GPU (R1, R3)", async () => {
    const runtimeDir = join(dir, "run");
    mkdirSync(runtimeDir);
    const fake = fakeHiddenHost(runtimeDir, { gpuNodes: () => null }, (command) => fakeCompositorStarts(runtimeDir, command));
    const engine = engineSpawner();
    const host = createEngineHost({
      engineArgs: ["--password-store=basic"],
      spawner: engine.spawner,
      endpointGraceMs: 50,
      startHiddenDisplay: (screen, runParent) => startHiddenDisplay(screen, runParent, fake.host),
    });
    const proc = await host.launch(launchOptions());
    const command = engine.children[0]!.command;
    expect(command.args).toContain("--disable-gpu");
    expect(command.args).toContain("--enable-unsafe-swiftshader");
    expect(command.args.filter((arg) => arg.startsWith("--ozone-platform="))).toEqual(["--ozone-platform=wayland"]);
    const compositor = fake.children.find((child) => isCompositor(child.command))!;
    expect(compositor.command.file).toBe("/usr/bin/kwin_wayland");
    expect(compositor.command.env!.KWIN_COMPOSE).toBe("Q");
    await proc.close();
  });

  it("starts no compositor for a visible launch", async () => {
    const display = displayDouble();
    const engine = engineSpawner();
    const host = createEngineHost({ engineArgs: ["--password-store=basic"], spawner: engine.spawner, endpointGraceMs: 50, startHiddenDisplay: display.start });
    const proc = await host.launch(launchOptions(null));
    expect(display.state.starts).toEqual([]);
    expect(engine.children[0]!.command.env?.WAYLAND_DISPLAY).toBeUndefined();
    await proc.close();
  });

  it("lets the fake engine ignore display, so core tests run as today", { timeout: 25_000 }, async () => {
    const display = displayDouble();
    const host = createEngineHost({ startupTimeoutMs: 20_000, startHiddenDisplay: display.start });
    const proc = await host.launch(launchOptions(SCREEN, null));
    expect(proc.sessionId).toMatch(/^fake-session-/);
    expect(display.state.starts).toEqual([]);
    await proc.close();
  });

  it("passes a refusal through and spawns no engine (R11)", async () => {
    const engine = engineSpawner();
    const host = createEngineHost({
      engineArgs: ["--password-store=basic"],
      spawner: engine.spawner,
      startHiddenDisplay: () => Promise.reject(new HiddenDisplayUnavailableError("a hidden display is not available: no bwrap on PATH")),
    });
    await expect(host.launch(launchOptions())).rejects.toThrow(HiddenDisplayUnavailableError);
    expect(engine.children).toEqual([]);
  });

  it("refuses a hidden launch when visible launches keep another password store (D11)", async () => {
    const display = displayDouble();
    const engine = engineSpawner();
    const host = createEngineHost({
      engineArgs: ["--no-sandbox"],
      spawner: engine.spawner,
      startHiddenDisplay: display.start,
    });
    await expect(host.launch(launchOptions())).rejects.toThrow(/--password-store=basic/);
    expect(display.state.starts).toEqual([]);
    expect(engine.children).toEqual([]);
  });

  it("passes a failed compositor start through and spawns no engine", async () => {
    const engine = engineSpawner();
    const host = createEngineHost({
      engineArgs: ["--password-store=basic"],
      spawner: engine.spawner,
      startHiddenDisplay: () => Promise.reject(new HiddenDisplayFailedError("the private compositor exited at start")),
    });
    await expect(host.launch(launchOptions())).rejects.toThrow(HiddenDisplayFailedError);
    expect(engine.children).toEqual([]);
  });
});

describe("EngineHost hidden lifecycle (R6)", () => {
  it("stops the compositor after the engine on close", async () => {
    const order: string[] = [];
    const display = displayDouble(order);
    const engine = engineSpawner(order);
    const host = createEngineHost({ engineArgs: ["--password-store=basic"], spawner: engine.spawner, endpointGraceMs: 50, startHiddenDisplay: display.start });
    const proc = await host.launch(launchOptions());
    await proc.close();
    expect(engine.children[0]!.signals).toEqual(["SIGTERM"]);
    expect(display.state.stops).toBeGreaterThanOrEqual(1);
    expect(order.at(-1)).toBe("compositor stop");
  });

  it("stops the compositor when the engine crashes, before exited resolves", async () => {
    const display = displayDouble();
    const engine = engineSpawner();
    const host = createEngineHost({ engineArgs: ["--password-store=basic"], spawner: engine.spawner, endpointGraceMs: 50, startHiddenDisplay: display.start });
    const proc = await host.launch(launchOptions());
    engine.children[0]!.finish({ code: null, signal: "SIGSEGV" });
    expect(await proc.exited).toEqual({ code: null, signal: "SIGSEGV" });
    expect(display.state.stops).toBe(1);
  });

  it("stops the compositor when the engine exits before its socket", async () => {
    const display = displayDouble();
    const engine = engineSpawner([], true);
    const host = createEngineHost({ engineArgs: ["--password-store=basic"], spawner: engine.spawner, endpointGraceMs: 50, startHiddenDisplay: display.start });
    await expect(host.launch(launchOptions())).rejects.toThrow(/engine exited before its socket was ready: code 21/);
    expect(display.state.stops).toBe(1);
  });

  it("stops the engine and the compositor when the handshake fails", async () => {
    const server = createServer((socket) => socket.end());
    await new Promise<void>((resolve) => server.listen(join(dir, "engine.sock"), resolve));
    const display = displayDouble();
    const engine = engineSpawner();
    const connect = async (): Promise<EngineClient> =>
      ({
        call: () => Promise.reject(new EngineCallError("config_mismatch", "the config differs")),
        close: async () => {},
      }) as EngineClient;
    const host = createEngineHost({
      engineArgs: ["--password-store=basic"],
      spawner: engine.spawner,
      endpointGraceMs: 2000,
      connect,
      startHiddenDisplay: display.start,
    });
    await expect(host.launch(launchOptions())).rejects.toThrow(/the config differs/);
    expect(engine.children[0]!.signals).toEqual(["SIGTERM"]);
    expect(display.state.stops).toBe(1);
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("stops the engine when the compositor dies, and the session ends", async () => {
    const display = displayDouble();
    const engine = engineSpawner();
    const host = createEngineHost({ engineArgs: ["--password-store=basic"], spawner: engine.spawner, endpointGraceMs: 50, startHiddenDisplay: display.start });
    const proc = await host.launch(launchOptions());
    display.exitCompositor({ code: 1, signal: null });
    expect((await proc.exited).signal).toBe("SIGTERM");
    expect(engine.children[0]!.signals).toEqual(["SIGTERM"]);
    expect(display.state.stops).toBe(1);
  });

  it("reports a cleanup failure on exited instead of losing it", async () => {
    const display = displayDouble();
    const engine = engineSpawner();
    const start = async (screen: HiddenScreen, runParent: string): Promise<HiddenDisplay> => ({
      ...(await display.start(screen, runParent)),
      stop: () => Promise.reject(new Error("EBUSY: run folder")),
    });
    const host = createEngineHost({ engineArgs: ["--password-store=basic"], spawner: engine.spawner, endpointGraceMs: 50, startHiddenDisplay: start });
    const proc = await host.launch(launchOptions());
    engine.children[0]!.finish({ code: 0, signal: null });
    const exit = await proc.exited;
    expect(exit.code).toBe(0);
    expect(exit.error?.message).toMatch(/the hidden display did not stop cleanly: EBUSY: run folder/);
  });
});

// The real startHiddenDisplay with process doubles: no compositor process and
// no run folder remain after the session ends.
describe("EngineHost hidden lifecycle with the real compositor start (R6)", () => {
  function realStart() {
    const runtimeDir = join(dir, "run");
    mkdirSync(runtimeDir);
    const fake = fakeHiddenHost(runtimeDir, {}, (command) => fakeCompositorStarts(runtimeDir, command));
    return { ...fake, runtimeDir, start: (screen: HiddenScreen, runParent: string) => startHiddenDisplay(screen, runParent, fake.host) };
  }

  const runFolders = () => readdirSync(dir).filter((name) => name.startsWith("hidden-"));

  it("leaves nothing after close", async () => {
    const display = realStart();
    const engine = engineSpawner();
    const host = createEngineHost({ engineArgs: ["--password-store=basic"], spawner: engine.spawner, endpointGraceMs: 50, startHiddenDisplay: display.start });
    const proc = await host.launch(launchOptions());
    expect(runFolders()).toHaveLength(1);
    const waylandDisplay = engine.children[0]!.command.env!.WAYLAND_DISPLAY!;
    expect(existsSync(waylandDisplay)).toBe(true);
    await proc.close();
    expect(display.children.every((child) => child.done)).toBe(true);
    expect(runFolders()).toEqual([]);
    expect(existsSync(waylandDisplay)).toBe(false);
  });

  it("leaves nothing after an engine crash", async () => {
    const display = realStart();
    const engine = engineSpawner();
    const host = createEngineHost({ engineArgs: ["--password-store=basic"], spawner: engine.spawner, endpointGraceMs: 50, startHiddenDisplay: display.start });
    const proc = await host.launch(launchOptions());
    engine.children[0]!.finish({ code: 139, signal: null });
    await proc.exited;
    expect(display.children.every((child) => child.done)).toBe(true);
    expect(runFolders()).toEqual([]);
  });

  it("leaves nothing after a failed launch", async () => {
    const display = realStart();
    const engine = engineSpawner([], true);
    const host = createEngineHost({ engineArgs: ["--password-store=basic"], spawner: engine.spawner, endpointGraceMs: 50, startHiddenDisplay: display.start });
    await expect(host.launch(launchOptions())).rejects.toThrow(/engine exited/);
    expect(display.children.every((child) => child.done)).toBe(true);
    expect(runFolders()).toEqual([]);
  });
});

// automation-port R15, risk 3.5: the engine of a hidden launch runs with no
// wrapper, so its fds 3 and 4 reach it, and no wrapper of the display gets them.
describe("EngineHost hidden launch with the DevTools pipe (automation-port R15)", () => {
  it("spawns the engine with the pipe stdio and the compositor and bus without it", async () => {
    const runtimeDir = join(dir, "run");
    mkdirSync(runtimeDir);
    const fake = fakeHiddenHost(runtimeDir, {}, (command) => fakeCompositorStarts(runtimeDir, command));
    const engine = engineSpawner();
    const host = createEngineHost({
      engineArgs: ["--password-store=basic"],
      spawner: engine.spawner,
      endpointGraceMs: 50,
      startHiddenDisplay: (screen, runParent) => startHiddenDisplay(screen, runParent, fake.host),
    });
    const proc = await host.launch({ ...launchOptions(), cdp: true });
    const command = engine.children[0]!.command;
    expect(command.file).toBe("/opt/engine/chrome");
    expect(command.args).toContain("--remote-debugging-pipe");
    expect(command.env!.WAYLAND_DISPLAY).toMatch(/antidetect-hidden-/);
    expect(commandStdio(command, null)).toEqual(["ignore", "ignore", "inherit", "pipe", "pipe"]);
    expect(commandStdio(command, 9)).toEqual(["ignore", 9, 9, "pipe", "pipe"]);
    expect(fake.children.some((child) => isCompositor(child.command))).toBe(true);
    for (const wrapper of fake.children) {
      expect(wrapper.command.cdpPipe).toBeUndefined();
      expect(commandStdio(wrapper.command, 9)).toHaveLength(3);
    }
    await proc.close();
  });
});
