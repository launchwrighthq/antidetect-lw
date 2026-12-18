// The engine host part of agent-display spec 2.3, 2.5 and 2.8: the off switch,
// the frame rate switch, the desktop session and the live move marker of an
// engine build.

import { afterEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { OFF_DESKTOP_SWITCH } from "@antidetect/contracts";
import { fakeDesktopPresence, NO_DESKTOP_PRESENCE_SWITCH, sampleDesktopConfig } from "@antidetect/fake-engine";
import { AutomationClient } from "../src/automationClient.ts";
import { desktopSessionGap, type DesktopSessionHost } from "../src/desktopSession.ts";
import { buildRealEngineCommand, type RealEngineParams } from "../src/engineCommand.ts";
import { createEngineHost, type EngineProcess } from "../src/engineHost.ts";
import { engineHasLiveMove, fileHolds, LIVE_MOVE_MARKER } from "../src/engineLiveMove.ts";
import { RecordingInjector } from "../src/input/recordingInjector.ts";

const WINDOW = { title: "test", color: "#2563EB", size: null, linuxClass: null };

function params(overrides: Partial<RealEngineParams> = {}): RealEngineParams {
  return {
    userDataDir: "/data/profiles/p1",
    socketPath: "/run/antidetect/p1.sock",
    proxy: null,
    deviceConfig: sampleDesktopConfig(),
    googleServices: true,
    hideExtensions: false,
    extraArgs: [],
    window: WINDOW,
    platform: "linux",
    ...overrides,
  };
}

let dir: string | undefined;
let proc: EngineProcess | undefined;

afterEach(async () => {
  await proc?.close();
  proc = undefined;
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

describe("real engine command (agent-display 2.5, 2.8)", () => {
  it("passes the device refresh rate, and 60 with no field", () => {
    const config = sampleDesktopConfig();
    const rated = { ...config, screen: { ...config.screen, refreshRate: 144 } };
    expect(buildRealEngineCommand("/opt/chrome", params({ deviceConfig: rated })).args).toContain("--antidetect-frame-rate=144");
    const plain = buildRealEngineCommand("/opt/chrome", params()).args;
    expect(plain.filter((arg) => arg.startsWith("--antidetect-frame-rate="))).toEqual(["--antidetect-frame-rate=60"]);
  });

  it("passes the frame rate on the private screen too, and not to a headless run", () => {
    const hidden = buildRealEngineCommand("/opt/chrome", params({ hiddenDisplay: { waylandDisplay: "/run/w", busAddress: "unix:path=/b" } }));
    expect(hidden.args).toContain("--antidetect-frame-rate=60");
    const headless = buildRealEngineCommand("/opt/chrome", params({ headless: true }));
    expect(headless.args.some((arg) => arg.startsWith("--antidetect-frame-rate"))).toBe(false);
  });

  it("an in-place hidden launch is the visible command plus the off switch, on the same window system", () => {
    const extraArgs = ["--ozone-platform=x11"];
    const visible = buildRealEngineCommand("/opt/chrome", params({ extraArgs }));
    const inPlace = buildRealEngineCommand("/opt/chrome", params({ extraArgs, offDesktop: true }));
    expect(inPlace.args.filter((arg) => arg !== OFF_DESKTOP_SWITCH)).toEqual(visible.args);
    expect(inPlace.args.filter((arg) => arg === OFF_DESKTOP_SWITCH)).toHaveLength(1);
    expect(inPlace.args).toContain("--ozone-platform=x11");
    expect(inPlace.env).toEqual(visible.env);
    expect(inPlace.unsetEnv).toBeUndefined();
    expect(visible.args).not.toContain(OFF_DESKTOP_SWITCH);
  });
});

describe("the fake engine through the host (agent-display 2.3)", () => {
  function launchFake(engineArgs: string[], offDesktop: boolean) {
    dir = mkdtempSync(join(tmpdir(), "antidetect-live-move-"));
    const socketPath = join(dir, "engine.sock");
    const host = createEngineHost({ startupTimeoutMs: 20_000, engineArgs });
    return {
      socketPath,
      launch: host.launch({
        deviceConfig: sampleDesktopConfig(),
        proxy: null,
        userDataDir: join(dir, "profile"),
        socketPath,
        googleServices: true,
        hideExtensions: false,
        window: WINDOW,
        ...(offDesktop ? { offDesktop: true as const } : {}),
      }),
    };
  }

  it("starts off the desktop and moves both ways over setDesktopPresence", { timeout: 25_000 }, async () => {
    const fake = launchFake([], true);
    proc = await fake.launch;
    expect((await fakeDesktopPresence(fake.socketPath)).startedOn).toBe(false);
    const automation = new AutomationClient(proc.client, new RecordingInjector());
    expect(await automation.direct("setDesktopPresence", { onDesktop: true })).toEqual({ onDesktop: true });
    expect(await automation.direct("setDesktopPresence", { onDesktop: false })).toEqual({ onDesktop: false });
    expect(await fakeDesktopPresence(fake.socketPath)).toEqual({ startedOn: false, onDesktop: false, calls: [true, false] });
  });

  it("an engine without the method answers unknown_method and starts on the desktop", { timeout: 25_000 }, async () => {
    const fake = launchFake([NO_DESKTOP_PRESENCE_SWITCH], true);
    proc = await fake.launch;
    const automation = new AutomationClient(proc.client, new RecordingInjector());
    await expect(automation.direct("setDesktopPresence", { onDesktop: false })).rejects.toMatchObject({ code: "unknown_method" });
    expect((await fakeDesktopPresence(fake.socketPath)).startedOn).toBe(true);
  });
});

describe("desktopSessionGap (agent-display 2.8)", () => {
  const host = (platform: NodeJS.Platform, env: NodeJS.ProcessEnv, uid: number | null = 1000, owner: number | null = 1000): DesktopSessionHost => ({
    platform,
    env,
    uid,
    consoleOwner: () => owner,
  });

  it("reads WAYLAND_DISPLAY or DISPLAY on Linux", () => {
    expect(desktopSessionGap(host("linux", { WAYLAND_DISPLAY: "wayland-0" }))).toBeNull();
    expect(desktopSessionGap(host("linux", { DISPLAY: ":1" }))).toBeNull();
    expect(desktopSessionGap(host("linux", {}))).toMatch(/no WAYLAND_DISPLAY and no DISPLAY/);
  });

  it("reads the console owner on macOS", () => {
    expect(desktopSessionGap(host("darwin", {}))).toBeNull();
    expect(desktopSessionGap(host("darwin", {}, 501, 0))).toMatch(/not logged in at the macOS console/);
  });

  it("refuses a Windows service in session 0", () => {
    expect(desktopSessionGap(host("win32", { SESSIONNAME: "Console", USERNAME: "person" }))).toBeNull();
    expect(desktopSessionGap(host("win32", { SESSIONNAME: "Services" }))).toMatch(/session 0/);
    expect(desktopSessionGap(host("win32", { USERNAME: "HOST$" }))).toMatch(/session 0/);
  });
});

describe("engineHasLiveMove (agent-display D9)", () => {
  function tree(files: Record<string, string>): string {
    dir = mkdtempSync(join(tmpdir(), "antidetect-live-marker-"));
    for (const [path, body] of Object.entries(files)) {
      mkdirSync(join(dir, path, ".."), { recursive: true });
      writeFileSync(join(dir, path), body);
    }
    return dir;
  }

  it("finds the switch name in a Linux binary and in the ui_base library of a component build", async () => {
    const root = tree({ "new/chrome": `ELF..${LIVE_MOVE_MARKER}..`, "old/chrome": "ELF..antidetect-form-fill-off..", "dev/chrome": "ELF", "dev/libui_base.so": LIVE_MOVE_MARKER });
    expect(await engineHasLiveMove(join(root, "new/chrome"), "linux")).toBe(true);
    expect(await engineHasLiveMove(join(root, "old/chrome"), "linux")).toBe(false);
    expect(await engineHasLiveMove(join(root, "dev/chrome"), "linux")).toBe(true);
  });

  it("reads chrome.dll beside chrome.exe on Windows and the framework of a macOS app", async () => {
    const root = tree({
      "win/chrome.exe": "MZ",
      "win/chrome.dll": `MZ${LIVE_MOVE_MARKER}`,
      "mac/Chromium.app/Contents/MacOS/Chromium": "launcher",
      "mac/Chromium.app/Contents/Frameworks/Chromium Framework.framework/Chromium Framework": `Mach-O${LIVE_MOVE_MARKER}`,
      "oldwin/chrome.exe": `MZ${LIVE_MOVE_MARKER}`,
      "oldwin/chrome.dll": "MZ",
    });
    expect(await engineHasLiveMove(join(root, "win/chrome.exe"), "win32")).toBe(true);
    expect(await engineHasLiveMove(join(root, "mac/Chromium.app/Contents/MacOS/Chromium"), "darwin")).toBe(true);
    expect(await engineHasLiveMove(join(root, "oldwin/chrome.exe"), "win32")).toBe(false);
  });

  it("finds a needle that crosses a read chunk", async () => {
    const chunk = 4 * 1024 * 1024;
    const body = Buffer.alloc(chunk + 64, 0x2e);
    body.write(LIVE_MOVE_MARKER, chunk - 5, "latin1");
    dir = mkdtempSync(join(tmpdir(), "antidetect-live-chunk-"));
    writeFileSync(join(dir, "chrome"), body);
    expect(await fileHolds(join(dir, "chrome"), LIVE_MOVE_MARKER)).toBe(true);
  });
});
