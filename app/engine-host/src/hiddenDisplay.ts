// The private compositor of a hidden launch (hidden-display spec 2.2, 2.3, 2.7,
// D1, D3, D8, D10). One kwin_wayland --virtual per session renders to memory
// and opens no window. bwrap gives it a /dev/dri with only the display GPU's
// two nodes. It runs on a private bus with private config, cache and state
// folders in a run folder, and the run folder goes when the display stops.

import { randomBytes } from "node:crypto";
import { accessSync, constants, existsSync } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import { delimiter, join } from "node:path";
import { lastLogLines, waitForPath } from "./childStartup.ts";
import { displayGpuNodes, type DrmNodes } from "./displayGpuNodes.ts";
import type { EngineCommand } from "./engineCommand.ts";
import { HiddenDisplayFailedError, HiddenDisplayUnavailableError } from "./errors.ts";
import { childProcessSpawner, type EngineExit, type ProcessSpawner } from "./processSpawner.ts";
import { startPrivateBus, type PrivateBus } from "./privateBus.ts";
import { stopProcess } from "./stopProcess.ts";

export interface HiddenScreen {
  width: number;
  height: number;
}

export interface HiddenDisplayHost {
  platform: NodeJS.Platform;
  env: NodeJS.ProcessEnv;
  which(name: string): string | null;
  gpuNodes(): DrmNodes | null;
  spawner: ProcessSpawner;
  exists(path: string): boolean;
  startTimeoutMs: number;
  stopGraceMs: number;
}

export interface HiddenDisplay {
  // The absolute compositor socket, for the engine's WAYLAND_DISPLAY (D9).
  waylandDisplay: string;
  busAddress: string;
  // True when the host has no DRM render node, so the compositor and the engine
  // draw in software (spec 2.2, 2.3). The engine then adds the SwiftShader
  // switches (engineCommand.ts).
  software: boolean;
  // Resolves when the compositor exits, for any cause.
  exited: Promise<EngineExit>;
  // Stops the compositor and the bus and removes the run folder. Idempotent.
  stop(): Promise<void>;
}

export interface HiddenDisplayTools {
  kwin: string;
  bwrap: string;
  dbusDaemon: string;
  runtimeDir: string;
  // The display GPU's DRM nodes, or null on a host with no GPU. Null runs the
  // software compositor path, which needs no node and no bwrap pin (spec 2.2).
  nodes: DrmNodes | null;
}

export const COMPOSITOR_SOCKET_PREFIX = "antidetect-hidden-";
// The user's display and session variables that the compositor does not get.
export const COMPOSITOR_UNSET_ENV: readonly string[] = [
  "DISPLAY",
  "WAYLAND_DISPLAY",
  "WAYLAND_SOCKET",
  "XAUTHORITY",
  "SESSION_MANAGER",
];

export function currentHiddenDisplayHost(): HiddenDisplayHost {
  return {
    platform: process.platform,
    env: process.env,
    which: (name) => findOnPath(name, process.env.PATH ?? ""),
    gpuNodes: () => displayGpuNodes(),
    spawner: childProcessSpawner(),
    exists: existsSync,
    startTimeoutMs: 10_000,
    stopGraceMs: 5_000,
  };
}

export const SHARED_PASSWORD_STORE = "--password-store=basic";

// The private bus holds no keyring, so a hidden engine keeps the cookie key in
// the basic store. A visible launch of the same profile must use that store too,
// or Show and the next hidden launch cannot decrypt its cookies (spec D11).
export function assertSharedPasswordStore(engineArgs: readonly string[]): void {
  if (engineArgs.includes(SHARED_PASSWORD_STORE)) return;
  throw new HiddenDisplayUnavailableError(
    `a hidden display is not available: the engine args (ANTIDETECT_ENGINE_ARGS) must hold ${SHARED_PASSWORD_STORE}, so visible and hidden launches share one cookie key`,
  );
}

// The tools of a hidden display, or HiddenDisplayUnavailableError naming the gap.
export function hiddenDisplayTools(host: HiddenDisplayHost): HiddenDisplayTools {
  const refuse = (gap: string) => new HiddenDisplayUnavailableError(`a hidden display is not available: ${gap}`);
  if (host.platform !== "linux") throw refuse(`the host is ${host.platform}, not Linux`);
  const runtimeDir = host.env.XDG_RUNTIME_DIR;
  if (!runtimeDir) throw refuse("XDG_RUNTIME_DIR is not set");
  const tool = (name: string) => {
    const path = host.which(name);
    if (!path) throw refuse(`no ${name} on PATH`);
    return path;
  };
  const kwin = tool("kwin_wayland");
  const bwrap = tool("bwrap");
  const dbusDaemon = tool("dbus-daemon");
  // A host with no DRM render node runs the software path instead of refusing
  // (spec 2.2, D1). It changes hidden-display spec D10. A container shows the
  // host GPU in /sys/class/drm but has no /dev/dri node, so a node that
  // /sys names but /dev lacks is also no GPU.
  const named = host.gpuNodes();
  const nodes = named && host.exists(named.card) && host.exists(named.render) ? named : null;
  return { kwin, bwrap, dbusDaemon, runtimeDir, nodes };
}

// KWin's own flags for a private virtual screen, after the binary.
const KWIN_VIRTUAL_ARGS: readonly string[] = ["--virtual", "--no-lockscreen", "--no-global-shortcuts", "--no-kactivities"];

// The environment of a software compositor (spec 2.2). KWin composites with
// QPainter and Mesa draws with llvmpipe, so the virtual backend needs no DRM
// render node.
const SOFTWARE_COMPOSITOR_ENV: Readonly<Record<string, string>> = {
  KWIN_COMPOSE: "Q",
  LIBGL_ALWAYS_SOFTWARE: "1",
  GALLIUM_DRIVER: "llvmpipe",
};

export function compositorCommand(
  tools: HiddenDisplayTools,
  socketName: string,
  screen: HiddenScreen,
  runDir: string,
  busAddress: string,
): EngineCommand {
  const kwinArgs = [
    ...KWIN_VIRTUAL_ARGS,
    ...["--socket", socketName, "--width", String(screen.width), "--height", String(screen.height)],
  ];
  const env = {
    DBUS_SESSION_BUS_ADDRESS: busAddress,
    XDG_CONFIG_HOME: join(runDir, "config"),
    XDG_CACHE_HOME: join(runDir, "cache"),
    XDG_STATE_HOME: join(runDir, "state"),
  };
  const logPath = join(runDir, "compositor.log");
  if (!tools.nodes) {
    // No GPU: run KWin directly in software, with no bwrap and no DRM pin.
    return { file: tools.kwin, args: kwinArgs, env: { ...env, ...SOFTWARE_COMPOSITOR_ENV }, unsetEnv: COMPOSITOR_UNSET_ENV, logPath };
  }
  const { card, render } = tools.nodes;
  return {
    file: tools.bwrap,
    args: [
      ...["--dev-bind", "/", "/", "--tmpfs", "/dev/dri", "--dev-bind", card, card, "--dev-bind", render, render],
      "--die-with-parent",
      "--",
      tools.kwin,
      ...kwinArgs,
    ],
    env,
    unsetEnv: COMPOSITOR_UNSET_ENV,
    logPath,
  };
}

// runParent is the per-user socket folder (mode 0700), which already exists.
export async function startHiddenDisplay(
  screen: HiddenScreen,
  runParent: string,
  host: HiddenDisplayHost = currentHiddenDisplayHost(),
): Promise<HiddenDisplay> {
  const tools = hiddenDisplayTools(host);
  const software = tools.nodes === null;
  const id = randomBytes(4).toString("hex");
  const socketName = `${COMPOSITOR_SOCKET_PREFIX}${id}`;
  const waylandDisplay = join(tools.runtimeDir, socketName);
  const runDir = join(runParent, `hidden-${id}`);
  await mkdir(runDir, { mode: 0o700 });
  for (const folder of ["config", "cache", "state"]) await mkdir(join(runDir, folder), { mode: 0o700 });

  let bus: PrivateBus | undefined;
  let compositor: ReturnType<ProcessSpawner["spawn"]> | undefined;
  const teardown = async (): Promise<void> => {
    if (compositor) await stopProcess(compositor, host.stopGraceMs);
    if (bus) await stopProcess(bus.process, host.stopGraceMs);
    await rm(runDir, { recursive: true, force: true });
    await rm(waylandDisplay, { force: true });
    await rm(`${waylandDisplay}.lock`, { force: true });
  };

  try {
    bus = await startPrivateBus(runDir, {
      bwrap: tools.bwrap,
      dbusDaemon: tools.dbusDaemon,
      software,
      spawner: host.spawner,
      exists: host.exists,
      timeoutMs: host.startTimeoutMs,
      stopGraceMs: host.stopGraceMs,
    });
    const command = compositorCommand(tools, socketName, screen, runDir, bus.address);
    compositor = host.spawner.spawn(command);
    const outcome = await waitForPath(waylandDisplay, host.startTimeoutMs, compositor.exited, host.exists);
    if (outcome !== "ready") {
      const log = await lastLogLines(command.logPath!);
      const reason = outcome === "exited" ? "exited at start" : `opened no socket in ${host.startTimeoutMs} ms`;
      throw new HiddenDisplayFailedError(`the private compositor ${reason}:\n${log}`);
    }
  } catch (error) {
    await teardown();
    throw error;
  }

  let stopping: Promise<void> | undefined;
  return {
    waylandDisplay,
    busAddress: bus.address,
    software,
    exited: compositor.exited,
    stop: () => (stopping ??= teardown()),
  };
}

export function findOnPath(name: string, path: string): string | null {
  for (const dir of path.split(delimiter)) {
    if (!dir) continue;
    const candidate = join(dir, name);
    try {
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== "ENOENT" && code !== "EACCES" && code !== "ENOTDIR") throw error;
    }
  }
  return null;
}
