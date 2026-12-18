// Process doubles for the hidden display tests. Each spawned command gets a
// child that records its kills and exits on the first one, unless told to
// ignore SIGTERM. A command with cdpPipe gets fd 3 and fd 4 streams.

import { existsSync, writeFileSync } from "node:fs";
import { PassThrough } from "node:stream";
import { dirname, join } from "node:path";
import type { EngineCommand } from "../src/engineCommand.ts";
import type { HiddenDisplayHost } from "../src/hiddenDisplay.ts";
import type { EngineExit, EngineProcessHandle, ProcessSpawner } from "../src/processSpawner.ts";

export interface FakeChild extends EngineProcessHandle {
  command: EngineCommand;
  signals: string[];
  finish(exit: EngineExit): void;
  done: boolean;
}

export interface FakeChildOptions {
  ignoreTerm?: boolean;
}

export function fakeChild(command: EngineCommand, pid: number, options: FakeChildOptions = {}): FakeChild {
  let resolve: (exit: EngineExit) => void = () => {};
  const exited = new Promise<EngineExit>((r) => (resolve = r));
  const child: FakeChild = {
    command,
    pid,
    exited,
    ...(command.cdpPipe ? { cdpStreams: { toEngine: new PassThrough(), fromEngine: new PassThrough() } } : {}),
    signals: [],
    done: false,
    finish(exit) {
      child.done = true;
      resolve(exit);
    },
    kill(signal = "SIGTERM") {
      child.signals.push(signal);
      if (signal === "SIGTERM" && options.ignoreTerm) return;
      child.finish({ code: null, signal });
    },
  };
  return child;
}

// onSpawn runs for each command and returns the options of its child.
export function fakeSpawner(onSpawn: (command: EngineCommand) => FakeChildOptions | void = () => {}) {
  const children: FakeChild[] = [];
  const spawner: ProcessSpawner = {
    spawn(command) {
      const child = fakeChild(command, 5000 + children.length, onSpawn(command) ?? {});
      children.push(child);
      return child;
    },
  };
  return { spawner, children };
}

export const FAKE_NODES = { card: "/dev/dri/card1", render: "/dev/dri/renderD128" };
export const FAKE_TOOLS: Record<string, string> = {
  kwin_wayland: "/usr/bin/kwin_wayland",
  bwrap: "/usr/bin/bwrap",
  "dbus-daemon": "/usr/bin/dbus-daemon",
};

// A hidden display host whose bus double creates its socket at spawn, as
// dbus-daemon does. behave decides what the compositor double does.
export function fakeHiddenHost(
  runtimeDir: string,
  overrides: Partial<HiddenDisplayHost> = {},
  behave: (command: EngineCommand) => FakeChildOptions | void = () => {},
) {
  const { spawner, children } = fakeSpawner((command) => {
    // dbus-daemon runs under bwrap (in args) on a GPU host, and directly (as
    // file) on a no-GPU host.
    if (command.args.includes(FAKE_TOOLS["dbus-daemon"]!) || command.file === FAKE_TOOLS["dbus-daemon"]) {
      const config = command.args.find((arg) => arg.startsWith("--config-file="))!.replace("--config-file=", "");
      writeFileSync(join(dirname(config), "bus"), "");
    }
    return behave(command);
  });
  const host: HiddenDisplayHost = {
    platform: "linux",
    env: { XDG_RUNTIME_DIR: runtimeDir, PATH: "/usr/bin" },
    which: (name) => FAKE_TOOLS[name] ?? null,
    gpuNodes: () => FAKE_NODES,
    spawner,
    // The fake display GPU nodes exist, so a default host takes the GPU path.
    exists: (path) => path === FAKE_NODES.card || path === FAKE_NODES.render || existsSync(path),
    startTimeoutMs: 300,
    stopGraceMs: 50,
    ...overrides,
  };
  return { host, children };
}

// The compositor double writes its log and opens its socket, as kwin_wayland does.
export function fakeCompositorStarts(runtimeDir: string, command: EngineCommand): void {
  if (!isCompositor(command)) return;
  const name = command.args[command.args.indexOf("--socket") + 1]!;
  writeFileSync(command.logPath!, "kwin_wayland: virtual backend up\n");
  writeFileSync(join(runtimeDir, name), "");
}

export function isCompositor(command: EngineCommand): boolean {
  // The GPU command runs kwin under bwrap (kwin in args); the software command
  // runs kwin directly (kwin as file).
  return command.args.includes(FAKE_TOOLS.kwin_wayland!) || command.file === FAKE_TOOLS.kwin_wayland;
}
