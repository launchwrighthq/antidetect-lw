import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { EngineCommand } from "../src/engineCommand.ts";
import { HiddenDisplayFailedError, HiddenDisplayUnavailableError } from "../src/errors.ts";
import {
  COMPOSITOR_SOCKET_PREFIX,
  compositorCommand,
  findOnPath,
  hiddenDisplayTools,
  startHiddenDisplay,
  type HiddenDisplayHost,
} from "../src/hiddenDisplay.ts";
import { busAddress, privateBusConfig } from "../src/privateBus.ts";
import {
  FAKE_NODES as NODES,
  FAKE_TOOLS,
  fakeCompositorStarts,
  fakeHiddenHost,
  fakeSpawner,
  isCompositor,
  type FakeChildOptions,
} from "./fakeProcesses.ts";

const TOOLS = FAKE_TOOLS;

let root: string;
let runtimeDir: string;
let runParent: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "hidden-display-"));
  runtimeDir = join(root, "run");
  runParent = join(runtimeDir, "antidetect-lw");
  mkdirSync(runParent, { recursive: true, mode: 0o700 });
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function host(overrides: Partial<HiddenDisplayHost> = {}, behave: (command: EngineCommand) => FakeChildOptions | void = () => {}) {
  return fakeHiddenHost(runtimeDir, overrides, behave);
}

function compositorStarts(command: EngineCommand): void {
  fakeCompositorStarts(runtimeDir, command);
}

describe("hiddenDisplayTools refuses an unsupported host (R11)", () => {
  it("names each gap", () => {
    const refusal = (overrides: Partial<HiddenDisplayHost>) => () => hiddenDisplayTools(host(overrides).host);
    expect(refusal({ platform: "darwin" })).toThrow(/the host is darwin, not Linux/);
    expect(refusal({ platform: "win32" })).toThrow(HiddenDisplayUnavailableError);
    expect(refusal({ which: (name) => (name === "kwin_wayland" ? null : TOOLS[name]!) })).toThrow(
      /no kwin_wayland on PATH/,
    );
    expect(refusal({ which: (name) => (name === "bwrap" ? null : TOOLS[name]!) })).toThrow(/no bwrap on PATH/);
    expect(refusal({ which: (name) => (name === "dbus-daemon" ? null : TOOLS[name]!) })).toThrow(
      /no dbus-daemon on PATH/,
    );
    expect(refusal({ env: {} })).toThrow(/XDG_RUNTIME_DIR is not set/);
  });

  it("starts no process and makes no run folder on a refusal", async () => {
    const { host: refused, children } = host({ which: () => null });
    await expect(startHiddenDisplay({ width: 1920, height: 1080 }, runParent, refused)).rejects.toThrow(
      HiddenDisplayUnavailableError,
    );
    expect(children).toEqual([]);
    expect(readdirSync(runParent)).toEqual([]);
  });
});

describe("compositorCommand (R3)", () => {
  const tools = { kwin: "/usr/bin/kwin_wayland", bwrap: "/usr/bin/bwrap", dbusDaemon: "/usr/bin/dbus-daemon", runtimeDir: "/run/user/1000", nodes: NODES };
  const command = compositorCommand(tools, "antidetect-hidden-ab12", { width: 1440, height: 900 }, "/run/user/1000/antidetect-lw/hidden-ab12", "unix:path=/run/user/1000/antidetect-lw/hidden-ab12/bus");

  it("runs kwin_wayland --virtual under bwrap with only the display GPU nodes", () => {
    expect(command.file).toBe("/usr/bin/bwrap");
    const split = command.args.indexOf("--");
    expect(command.args.slice(0, split)).toEqual([
      "--dev-bind", "/", "/",
      "--tmpfs", "/dev/dri",
      "--dev-bind", "/dev/dri/card1", "/dev/dri/card1",
      "--dev-bind", "/dev/dri/renderD128", "/dev/dri/renderD128",
      "--die-with-parent",
    ]);
    expect(command.args.slice(split + 1)).toEqual([
      "/usr/bin/kwin_wayland",
      "--virtual", "--no-lockscreen", "--no-global-shortcuts", "--no-kactivities",
      "--socket", "antidetect-hidden-ab12",
      "--width", "1440", "--height", "900",
    ]);
  });

  it("gives it the private bus and private folders, and none of the user's display variables", () => {
    expect(command.env).toEqual({
      DBUS_SESSION_BUS_ADDRESS: "unix:path=/run/user/1000/antidetect-lw/hidden-ab12/bus",
      XDG_CONFIG_HOME: "/run/user/1000/antidetect-lw/hidden-ab12/config",
      XDG_CACHE_HOME: "/run/user/1000/antidetect-lw/hidden-ab12/cache",
      XDG_STATE_HOME: "/run/user/1000/antidetect-lw/hidden-ab12/state",
    });
    expect(command.unsetEnv).toEqual(expect.arrayContaining(["DISPLAY", "WAYLAND_DISPLAY"]));
    expect(command.logPath).toBe("/run/user/1000/antidetect-lw/hidden-ab12/compositor.log");
  });
});

describe("the software compositor on a host with no GPU (R1, R2)", () => {
  it("hiddenDisplayTools returns null nodes instead of refusing", () => {
    const tools = hiddenDisplayTools(host({ gpuNodes: () => null }).host);
    expect(tools.nodes).toBeNull();
    expect(tools.kwin).toBe("/usr/bin/kwin_wayland");
  });

  it("treats a node that /sys names but /dev lacks as no GPU, as a container does", () => {
    const tools = hiddenDisplayTools(host({ gpuNodes: () => NODES, exists: () => false }).host);
    expect(tools.nodes).toBeNull();
  });

  it("compositorCommand runs kwin directly in software, with no bwrap and no DRM pin", () => {
    const tools = { kwin: "/usr/bin/kwin_wayland", bwrap: "/usr/bin/bwrap", dbusDaemon: "/usr/bin/dbus-daemon", runtimeDir: "/run/user/1000", nodes: null };
    const command = compositorCommand(tools, "antidetect-hidden-ab12", { width: 1440, height: 900 }, "/run/user/1000/antidetect-lw/hidden-ab12", "unix:path=/run/user/1000/antidetect-lw/hidden-ab12/bus");
    expect(command.file).toBe("/usr/bin/kwin_wayland");
    expect(command.args).toEqual([
      "--virtual", "--no-lockscreen", "--no-global-shortcuts", "--no-kactivities",
      "--socket", "antidetect-hidden-ab12",
      "--width", "1440", "--height", "900",
    ]);
    expect(command.args).not.toContain("--dev-bind");
    expect(command.env).toMatchObject({ KWIN_COMPOSE: "Q", LIBGL_ALWAYS_SOFTWARE: "1", GALLIUM_DRIVER: "llvmpipe" });
  });

  it("starts the bus and the compositor directly, with no bwrap, so a container needs no user namespace", async () => {
    const { host: h, children } = host({ gpuNodes: () => null }, compositorStarts);
    const display = await startHiddenDisplay({ width: 1920, height: 1080 }, runParent, h);
    expect(display.software).toBe(true);
    const [bus, compositor] = children;
    expect(bus!.command.file).toBe("/usr/bin/dbus-daemon");
    expect(compositor!.command.file).toBe("/usr/bin/kwin_wayland");
    expect([...bus!.command.args, ...compositor!.command.args]).not.toContain("/usr/bin/bwrap");
    expect(bus!.command.file).not.toBe("/usr/bin/bwrap");
    expect(compositor!.command.file).not.toBe("/usr/bin/bwrap");
    await display.stop();
  });

  it("marks the display not software on a host with a GPU", async () => {
    const { host: h } = host({}, compositorStarts);
    const display = await startHiddenDisplay({ width: 1920, height: 1080 }, runParent, h);
    expect(display.software).toBe(false);
    await display.stop();
  });
});

describe("privateBusConfig", () => {
  it("has no servicedir, EXTERNAL auth and a listen path in the run folder", () => {
    const config = privateBusConfig("/run/user/1000/antidetect-lw/hidden-ab12/bus");
    expect(config).toContain("<listen>unix:path=/run/user/1000/antidetect-lw/hidden-ab12/bus</listen>");
    expect(config).toContain("<auth>EXTERNAL</auth>");
    expect(config).not.toMatch(/servicedir|standard_session_servicedirs/);
  });

  it("escapes a path byte outside the D-Bus address set", () => {
    expect(busAddress("/run/a b/bus")).toBe("unix:path=/run/a%20b/bus");
  });
});

describe("startHiddenDisplay", () => {
  it("starts the bus, then the compositor, and returns the absolute socket (R3)", async () => {
    const { host: h, children } = host({}, compositorStarts);
    const display = await startHiddenDisplay({ width: 1920, height: 1080 }, runParent, h);
    const [bus, compositor] = children;
    expect(bus!.command.file).toBe("/usr/bin/bwrap");
    const busArgs = bus!.command.args;
    expect(busArgs.slice(0, busArgs.indexOf("--"))).toEqual(["--dev-bind", "/", "/", "--die-with-parent"]);
    expect(busArgs.slice(busArgs.indexOf("--") + 1, busArgs.indexOf("--") + 2)).toEqual(["/usr/bin/dbus-daemon"]);
    expect(busArgs).toEqual(expect.arrayContaining(["--nofork", "--nopidfile"]));
    expect(compositor!.command.file).toBe("/usr/bin/bwrap");
    expect(display.waylandDisplay).toMatch(new RegExp(`^${runtimeDir}/${COMPOSITOR_SOCKET_PREFIX}[0-9a-f]{8}$`));
    expect(compositor!.command.args).toContain(display.waylandDisplay.slice(runtimeDir.length + 1));
    const [runFolder] = readdirSync(runParent);
    expect(runFolder).toMatch(/^hidden-[0-9a-f]{8}$/);
    expect(display.busAddress).toBe(`unix:path=${join(runParent, runFolder!, "bus")}`);
    expect(compositor!.command.env!.DBUS_SESSION_BUS_ADDRESS).toBe(display.busAddress);
    expect(compositor!.command.env!.XDG_CONFIG_HOME).toBe(join(runParent, runFolder!, "config"));
    expect(existsSync(join(runParent, runFolder!, "config"))).toBe(true);
    await display.stop();
  });

  it("stops both processes and removes the run folder and socket on stop, once (R6)", async () => {
    const { host: h, children } = host({}, compositorStarts);
    const display = await startHiddenDisplay({ width: 800, height: 600 }, runParent, h);
    await Promise.all([display.stop(), display.stop()]);
    expect(children.map((child) => child.signals)).toEqual([["SIGTERM"], ["SIGTERM"]]);
    expect(readdirSync(runParent)).toEqual([]);
    expect(existsSync(display.waylandDisplay)).toBe(false);
    expect((await display.exited).signal).toBe("SIGTERM");
  });

  it("sends SIGKILL to a compositor that ignores SIGTERM", async () => {
    const { host: h, children } = host({}, (command) => {
      compositorStarts(command);
      return isCompositor(command) ? { ignoreTerm: true } : undefined;
    });
    const display = await startHiddenDisplay({ width: 800, height: 600 }, runParent, h);
    await display.stop();
    expect(children[1]!.signals).toEqual(["SIGTERM", "SIGKILL"]);
  });

  it("fails with the log lines and cleans up when the socket never appears", async () => {
    const { host: h, children } = host({}, (command) => {
      if (isCompositor(command)) writeFileSync(command.logPath!, "line 1\nkwin_wayland: no EGL display\n");
    });
    const failure = startHiddenDisplay({ width: 800, height: 600 }, runParent, h);
    await expect(failure).rejects.toThrow(HiddenDisplayFailedError);
    await expect(failure).rejects.toThrow(/opened no socket in 300 ms:\nline 1\nkwin_wayland: no EGL display/);
    expect(children.every((child) => child.done)).toBe(true);
    expect(readdirSync(runParent)).toEqual([]);
  });

  it("fails at once when the compositor exits at start", async () => {
    const { host: h, children } = host({ startTimeoutMs: 5_000 }, (command) => {
      if (!isCompositor(command)) return;
      writeFileSync(command.logPath!, "bwrap: setting up uid map: Permission denied\n");
      queueMicrotask(() => children[1]!.finish({ code: 1, signal: null }));
    });
    const started = Date.now();
    await expect(startHiddenDisplay({ width: 800, height: 600 }, runParent, h)).rejects.toThrow(
      /compositor exited at start:\nbwrap: setting up uid map/,
    );
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(children[0]!.done).toBe(true);
    expect(readdirSync(runParent)).toEqual([]);
  });

  it("fails without a compositor when the bus does not start", async () => {
    const spawned = fakeSpawner();
    const { host: h, children } = host({ spawner: spawned.spawner });
    await expect(startHiddenDisplay({ width: 800, height: 600 }, runParent, h)).rejects.toThrow(
      /private bus opened no socket in 300 ms:\n\(no log written\)/,
    );
    expect(children).toEqual([]);
    expect(spawned.children.map((child) => child.command.args.includes("/usr/bin/dbus-daemon"))).toEqual([true]);
    expect(readdirSync(runParent)).toEqual([]);
  });
});

describe("findOnPath", () => {
  it("finds an executable and skips a missing or plain file", () => {
    const bin = join(root, "bin");
    mkdirSync(bin);
    writeFileSync(join(bin, "tool"), "#!/bin/sh\n", { mode: 0o755 });
    writeFileSync(join(bin, "plain"), "", { mode: 0o644 });
    expect(findOnPath("tool", `${join(root, "none")}:${bin}`)).toBe(join(bin, "tool"));
    expect(findOnPath("plain", bin)).toBeNull();
    expect(findOnPath("missing", bin)).toBeNull();
  });
});
