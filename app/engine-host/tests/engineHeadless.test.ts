import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sampleDesktopConfig } from "@antidetect/fake-engine";
import type { ProxyConfig } from "@antidetect/contracts";
import type { LeaseManager } from "@antidetect/proxy";
import {
  buildRealEngineCommand,
  DEVICE_CONFIG_FLAG,
  FONT_SET_FLAG,
  GOOGLE_DISABLE_FLAGS,
  HEADLESS_FLAG,
  HIDE_EXTENSIONS_FLAG,
  type EngineCommand,
  type RealEngineParams,
} from "../src/engineCommand.ts";
import { createEngineHost, type EngineLaunchOptions, type EngineProcess } from "../src/engineHost.ts";
import type { EngineExit, ProcessSpawner } from "../src/processSpawner.ts";

const AUTH_PROXY: ProxyConfig = { type: "HTTP", host: "proxy.example", port: 8080, username: "u", password: "p" };

function headlessParams(overrides: Partial<RealEngineParams> = {}): RealEngineParams {
  return {
    userDataDir: "/tmp/cookie-read/copy",
    socketPath: "/tmp/cookie-read/engine.sock",
    proxy: AUTH_PROXY,
    deviceConfig: sampleDesktopConfig(),
    googleServices: true,
    hideExtensions: true,
    window: { title: "demo-shop", color: "#A855F7", size: { width: 1280, height: 800 }, linuxClass: "antidetect-p1" },
    fontSet: { path: "/tmp/fonts.json", env: { FONTCONFIG_FILE: "/tmp/fonts.conf" } },
    extraArgs: ["--password-store=basic", "--no-sandbox", "--ozone-platform=x11"],
    platform: "linux",
    vulkanEnv: { VK_DRIVER_FILES: "/usr/share/vulkan/icd.d/intel.json" },
    hiddenDisplay: { waylandDisplay: "/run/p1/wayland-0", busAddress: "unix:path=/run/p1/bus" },
    headless: true,
    ...overrides,
  };
}

const WINDOW_SWITCHES = ["--antidetect-profile-name=", "--antidetect-profile-color=", "--window-size=", "--start-maximized", "--class="];

describe("buildRealEngineCommand with headless", () => {
  it("adds --headless=new and keeps the socket, the device config and the user-data-dir", () => {
    const command = buildRealEngineCommand("/opt/engine/chrome", headlessParams());
    expect(command.args[0]).toBe(HEADLESS_FLAG);
    expect(command.args).toContain("--user-data-dir=/tmp/cookie-read/copy");
    expect(command.args).toContain("--antidetect-ipc-socket=/tmp/cookie-read/engine.sock");
    expect(command.args.some((arg) => arg.startsWith(`${DEVICE_CONFIG_FLAG}=`))).toBe(true);
  });

  it("has no window, proxy, font set, hidden display or session restore switch", () => {
    const command = buildRealEngineCommand("/opt/engine/chrome", headlessParams());
    for (const prefix of WINDOW_SWITCHES) expect(command.args.some((arg) => arg.startsWith(prefix))).toBe(false);
    expect(command.args.some((arg) => arg.startsWith("--proxy-server") || arg.startsWith("--proxy-bypass-list"))).toBe(false);
    expect(command.args.some((arg) => arg.startsWith(FONT_SET_FLAG))).toBe(false);
    expect(command.args).not.toContain(HIDE_EXTENSIONS_FLAG);
    expect(command.args).not.toContain("--restore-last-session");
    expect(command.args).not.toContain("--ozone-platform=wayland");
    expect(command.args.some((arg) => arg.startsWith("--ozone-platform="))).toBe(false);
    expect(command.env).toBeUndefined();
  });

  it("keeps the host arguments, turns Google traffic off and opens about:blank only", () => {
    const command = buildRealEngineCommand("/opt/engine/chrome", headlessParams());
    expect(command.args).toContain("--password-store=basic");
    expect(command.args).toContain("--no-sandbox");
    for (const flag of GOOGLE_DISABLE_FLAGS) expect(command.args).toContain(flag);
    expect(command.args.filter((arg) => !arg.startsWith("--"))).toEqual(["about:blank"]);
  });

  it("drops the display variables of the user's desktop and keeps the session bus", () => {
    const command = buildRealEngineCommand("/opt/engine/chrome", headlessParams());
    expect(command.unsetEnv).toEqual(expect.arrayContaining(["DISPLAY", "WAYLAND_DISPLAY", "XAUTHORITY", "WAYLAND_SOCKET"]));
    expect(command.unsetEnv).not.toContain("DBUS_SESSION_BUS_ADDRESS");
  });

  it("leaves a windowed launch unchanged", () => {
    const { headless: _headless, hiddenDisplay: _hidden, ...windowed } = headlessParams();
    const command = buildRealEngineCommand("/opt/engine/chrome", { ...windowed, proxy: null });
    expect(command.args).not.toContain(HEADLESS_FLAG);
    expect(command.args).toContain("--antidetect-profile-name=demo-shop");
    expect(command.args).toContain("--restore-last-session");
  });
});

// A real engine double: it stays up until killed and never opens the socket.
function silentEngine() {
  let finish: (exit: EngineExit) => void = () => {};
  const exited = new Promise<EngineExit>((resolve) => (finish = resolve));
  const spawned: EngineCommand[] = [];
  const spawner: ProcessSpawner = {
    spawn(command) {
      spawned.push(command);
      return { pid: 4545, exited, kill: () => finish({ code: null, signal: "SIGTERM" }) };
    },
  };
  return { spawner, spawned };
}

describe("EngineHost headless launch", () => {
  let dir: string | undefined;
  let proc: EngineProcess | undefined;

  afterEach(async () => {
    if (proc) await proc.close();
    proc = undefined;
    if (dir) await rm(dir, { recursive: true, force: true });
    dir = undefined;
  });

  async function options(extra: Partial<EngineLaunchOptions> = {}): Promise<EngineLaunchOptions> {
    dir = await mkdtemp(join(tmpdir(), "antidetect-headless-"));
    return {
      deviceConfig: sampleDesktopConfig(),
      proxy: AUTH_PROXY,
      userDataDir: join(dir, "copy"),
      socketPath: join(dir, "engine.sock"),
      googleServices: true,
      hideExtensions: false,
      window: { title: "test", color: "#2563EB", size: null, linuxClass: null },
      display: { width: 1920, height: 1080 },
      headless: true,
      ...extra,
    };
  }

  it("starts no relay and no hidden display, and spawns the headless command", async () => {
    const { spawner, spawned } = silentEngine();
    const started: string[] = [];
    const host = createEngineHost({
      engineArgs: ["--password-store=basic"],
      spawner,
      endpointGraceMs: 50,
      startRelay: () => {
        started.push("relay");
        return Promise.reject(new Error("no relay expected"));
      },
      startHiddenDisplay: () => {
        started.push("display");
        return Promise.reject(new Error("no hidden display expected"));
      },
    });
    proc = await host.launch(await options({ enginePath: "/opt/engine/chrome" }));
    expect(started).toEqual([]);
    expect(spawned[0]!.args).toContain(HEADLESS_FLAG);
    expect(spawned[0]!.args.some((arg) => arg.startsWith("--proxy-server"))).toBe(false);
    expect(spawned[0]!.env).toBeUndefined();
  });

  it("refuses a lease manager and stops it", async () => {
    const { spawner, spawned } = silentEngine();
    let stopped = 0;
    const manager = { stop: () => (stopped += 1) } as unknown as LeaseManager;
    const host = createEngineHost({ spawner, endpointGraceMs: 50 });
    await expect(host.launch(await options({ leaseManager: manager, enginePath: "/opt/engine/chrome" }))).rejects.toThrow(/headless launch .* no lease manager/);
    expect(stopped).toBe(1);
    expect(spawned).toEqual([]);
  });

  it("launches the fake engine with headless and reads every cookie", { timeout: 25_000 }, async () => {
    const host = createEngineHost({ startupTimeoutMs: 20_000 });
    proc = await host.launch(await options({ proxy: null }));
    expect(proc.sessionId).toMatch(/^fake-session-/);
    await proc.client.call("navigate", { url: "https://example.com/" });
    const { cookies } = await proc.client.call("getCookies", {});
    expect(cookies.map((cookie) => cookie.name).sort()).toEqual(["prefs", "sid"]);
  });
});
