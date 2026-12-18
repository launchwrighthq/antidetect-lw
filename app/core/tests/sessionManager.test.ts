// The session manager launch path (spec section 2.5, options 1 to 3). It builds
// the device config from a hardware preset, threads the Google-services toggle to
// the engine host, routes a TOR profile over the local TOR SOCKS endpoint, and
// reports the live tile state. A fake engine host records the launch options, so
// no real process runs.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { hostname } from "node:os";
import { loadReleases } from "@antidetect/device-catalog";
import { defaultProfileOptions, type IpIntel, type ProfileOptions } from "@antidetect/contracts";
import { PassThrough } from "node:stream";
import { CdpPipe, ExtensionPathError, type EngineClient, type EngineHost, type EngineLaunchOptions } from "@antidetect/engine-host";
import { sampleDesktopConfig } from "@antidetect/fake-engine";
import type { BrowserProfile, ProfileStore } from "@antidetect/profiles";
import {
  createSessionManager,
  staticEngineStore,
  type DeviceDb,
  type InstalledEngine,
  type LaunchGate,
  type SessionManagerDeps,
  type TorEndpoint,
} from "../src/index.ts";
import { withCatalog } from "../src/deviceCatalog.ts";
import { HttpError } from "../src/errors.ts";
import { deviceCatalog } from "../src/hardwarePresets.ts";

// A pipe with no Chrome behind it, as a real engine host returns for a CDP launch.
function idlePipe(): CdpPipe {
  return new CdpPipe({ toEngine: new PassThrough(), fromEngine: new PassThrough() });
}

function fakeProfile(): BrowserProfile {
  return {
    id: "p1",
    name: "P1",
    status: "new",
    deviceProfileId: "dev-desktop",
    userDataDir: join(tmpdir(), "antidetect-sm", "p1"),
    seeds: { canvas: "c-seed", audio: "a-seed", webgl: "w-seed", rects: "r-seed" },
    createdAt: new Date().toISOString(),
  };
}

const fakeDeviceDb: DeviceDb = {
  getConfig: () => sampleDesktopConfig(),
  getRow: () => null,
  listRows: () => [],
  close: () => {},
};

interface Setup {
  sessions: ReturnType<typeof createSessionManager>;
  lastLaunch: () => EngineLaunchOptions | undefined;
  exitEngine: () => void;
  closes: () => number;
}

// withPipe acts as the real engine host: a launch with cdp gets a pipe. Without
// it the host acts as the fake engine, which never has one (automation-port D12).
function setup(
  options: ProfileOptions,
  torEndpoint?: TorEndpoint,
  extra: Partial<SessionManagerDeps> = {},
  withPipe = false,
): Setup {
  const profile = fakeProfile();
  let captured: EngineLaunchOptions | undefined;
  let exitEngine: () => void = () => {};
  let closes = 0;
  const engineHost: EngineHost = {
    launch: async (opts) => {
      captured = opts;
      const exited = new Promise<{ code: number | null; signal: null }>((resolve) => {
        exitEngine = () => resolve({ code: 0, signal: null });
      });
      return {
        sessionId: "fake-session-sm",
        socketPath: opts.socketPath,
        pid: 321,
        client: { call: async () => ({}), close: async () => {} } as unknown as EngineClient,
        cdp: withPipe && opts.cdp === true ? idlePipe() : null,
        exited,
        close: async () => {
          closes += 1;
        },
      };
    },
  };
  const profiles = {
    get: async () => profile,
    update: async () => profile,
  } as unknown as ProfileStore;
  const sessions = createSessionManager({
    engineHost,
    profiles,
    deviceDb: fakeDeviceDb,
    proxyConfigFor: () => Promise.resolve(null),
    optionsFor: () => options,
    torEndpoint: () => torEndpoint,
    listenPort: () => 5311,
    ...extra,
  });
  return { sessions, lastLaunch: () => captured, exitEngine: () => exitEngine(), closes: () => closes };
}

function cdpOptions(enabled: boolean): ProfileOptions {
  const defaults = defaultProfileOptions();
  return { ...defaults, automation: { ...defaults.automation, cdp: { enabled, humanInput: true } } };
}

describe("sessionManager CDP launch (automation-port)", () => {
  it("sets navigator.webdriver false in every launch config, switch off or on (R7)", async () => {
    for (const enabled of [false, true]) {
      const { sessions, lastLaunch } = setup(cdpOptions(enabled), undefined, {}, true);
      await sessions.launch("p1");
      expect(lastLaunch()!.deviceConfig.navigator.webdriver).toBe(false);
    }
  });

  it("asks the engine host for the pipe only with the switch on (R3)", async () => {
    const off = setup(cdpOptions(false), undefined, {}, true);
    expect((await off.sessions.launch("p1")).cdp).toBeNull();
    expect(off.lastLaunch()!.cdp).toBe(false);

    const on = setup(cdpOptions(true), undefined, {}, true);
    const session = await on.sessions.launch("p1");
    expect(on.lastLaunch()!.cdp).toBe(true);
    expect(session.cdp).not.toBeNull();
  });

  it("opens no endpoint when the engine gives no pipe, as the fake engine (R16)", async () => {
    const { sessions, lastLaunch } = setup(cdpOptions(true));
    const session = await sessions.launch("p1");
    expect(lastLaunch()!.cdp).toBe(true);
    expect(session.cdp).toBeNull();
  });

  it("gives each launch a new 32-byte token on the core's listen port, gone after stop (R6)", async () => {
    const { sessions } = setup(cdpOptions(true), undefined, {}, true);
    const first = (await sessions.launch("p1")).cdp!.endpoint();
    const token = first.wsEndpoint.split("/").pop()!;
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/u);
    expect(first).toEqual({
      wsEndpoint: `ws://127.0.0.1:5311/cdp/p1/${token}`,
      httpEndpoint: `http://127.0.0.1:5311/cdp/p1/${token}`,
      connected: false,
    });
    await sessions.stop("p1");
    expect(sessions.get("p1")).toBeUndefined();
    const second = (await sessions.launch("p1")).cdp!;
    expect(second.endpoint().wsEndpoint).not.toBe(first.wsEndpoint);
    expect(second.access.accepts(token)).toBe(false);
  });
});

describe("sessionManager launch options", () => {
  it("builds the device config from the hardware preset, with the stored canvas, audio and webgl seeds and an empty rects seed", async () => {
    const options = { ...defaultProfileOptions(), hardwarePresetId: "macbook-pro-14-m3-2023-macos15" };
    const { sessions, lastLaunch } = setup(options);
    await sessions.launch("p1");
    const config = lastLaunch()!.deviceConfig;
    expect(config.navigator.platform).toBe("MacIntel");
    expect(config.navigator.userAgentData.platform).toBe("macOS");
    expect(config.noiseSeeds).toEqual({ canvas: "c-seed", audio: "a-seed", webgl: "w-seed", rects: "" });
  });

  it("applies the Advanced overrides on top of the preset device config", async () => {
    const options: ProfileOptions = {
      ...defaultProfileOptions(),
      hardwarePresetId: "macbook-pro-14-m3-2023-macos15",
      advancedOverrides: {
        cpuArchitecture: "x86",
        webglUnmaskedVendor: "Custom Vendor",
        webglUnmaskedRenderer: "Custom Renderer",
        hardwareConcurrency: 4,
        deviceMemory: 8,
        maxTouchPoints: 5,
        sensorsAvailable: true,
      },
    };
    const { sessions, lastLaunch } = setup(options);
    await sessions.launch("p1");
    const config = lastLaunch()!.deviceConfig;
    expect(config.navigator.userAgentData.architecture).toBe("x86");
    expect(config.webgl.unmaskedVendor).toBe("Custom Vendor");
    expect(config.webgl.unmaskedRenderer).toBe("Custom Renderer");
    expect(config.navigator.hardwareConcurrency).toBe(4);
    expect(config.navigator.deviceMemory).toBe(8);
    expect(config.navigator.maxTouchPoints).toBe(5);
    expect(config.sensors.available).toBe(true);
    // An unset surface keeps the preset value.
    expect(config.navigator.platform).toBe("MacIntel");
  });

  it("threads the Google-services toggle to the engine host", async () => {
    const off = setup(defaultProfileOptions());
    await off.sessions.launch("p1");
    expect(off.lastLaunch()!.googleServices).toBe(false);

    const on = setup({ ...defaultProfileOptions(), googleServices: true });
    await on.sessions.launch("p1");
    expect(on.lastLaunch()!.googleServices).toBe(true);
  });

  it("threads the Hide extensions toggle to the engine host, default on", async () => {
    const hidden = setup(defaultProfileOptions());
    await hidden.sessions.launch("p1");
    expect(hidden.lastLaunch()!.hideExtensions).toBe(true);

    const shown = setup({ ...defaultProfileOptions(), hideExtensions: false });
    await shown.sessions.launch("p1");
    expect(shown.lastLaunch()!.hideExtensions).toBe(false);
  });

  it("threads the formFill option to the engine host, default on", async () => {
    const on = setup(defaultProfileOptions());
    await on.sessions.launch("p1");
    expect(on.lastLaunch()!.formFill).toBe(true);

    const off = setup({ ...defaultProfileOptions(), formFill: false });
    await off.sessions.launch("p1");
    expect(off.lastLaunch()!.formFill).toBe(false);
  });

  it("routes a TOR profile over the local TOR SOCKS endpoint", async () => {
    const { sessions, lastLaunch } = setup({ ...defaultProfileOptions(), tor: true }, { host: "127.0.0.1", port: 9050 });
    await sessions.launch("p1");
    expect(lastLaunch()!.proxy).toEqual({ type: "SOCKS5", host: "127.0.0.1", port: 9050 });
  });

  it("fails with a clear error when TOR is on but no endpoint is configured", async () => {
    const { sessions } = setup({ ...defaultProfileOptions(), tor: true });
    await expect(sessions.launch("p1")).rejects.toThrow(/TOR SOCKS endpoint/);
  });

  it("reports the tile status idle, running, idle across a launch and stop", async () => {
    const { sessions } = setup(defaultProfileOptions());
    expect(sessions.tileStatus("p1")).toBe("idle");
    await sessions.launch("p1");
    expect(sessions.tileStatus("p1")).toBe("running");
    await sessions.stop("p1");
    expect(sessions.tileStatus("p1")).toBe("idle");
  });

  it("stores the display and gives the engine host a screen only for a hidden launch", async () => {
    const { sessions, lastLaunch } = setup(defaultProfileOptions());
    expect((await sessions.launch("p1")).display).toBe("visible");
    expect(lastLaunch()!.display).toBeUndefined();
    await sessions.stop("p1");
    expect((await sessions.launch("p1", { display: "hidden" })).display).toBe("hidden");
    expect(lastLaunch()!.display).toEqual({ width: 1920, height: 1080 });
  });

  it("refuses a second launch with already_running and the running display", async () => {
    const { sessions } = setup(defaultProfileOptions());
    await sessions.launch("p1", { display: "hidden" });
    await expect(sessions.launch("p1")).rejects.toMatchObject({
      statusCode: 409,
      code: "already_running",
      fields: { display: "hidden" },
    });
  });

  it("closes the engine once when a show races a stop", async () => {
    const { sessions, closes } = setup(defaultProfileOptions());
    await sessions.launch("p1", { display: "hidden" });
    await Promise.all([sessions.stop("p1"), sessions.stop("p1")]);
    expect(closes()).toBe(1);
    expect(sessions.tileStatus("p1")).toBe("idle");
  });

  it("reads idle again when the user closes the browser window", async () => {
    const { sessions, exitEngine } = setup(defaultProfileOptions());
    await sessions.launch("p1");
    expect(sessions.tileStatus("p1")).toBe("running");
    exitEngine();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(sessions.tileStatus("p1")).toBe("idle");
  });

  it("gives dropFiles the window estimate as its viewport fallback", async () => {
    const config = sampleDesktopConfig();
    const calls: Array<{ method: string; params: unknown }> = [];
    const client = {
      call: async (method: string, params: unknown) => {
        calls.push({ method, params });
        if (method === "evaluate") return { kind: "script", world: "isolated", ok: false, error: "no frame" };
        if (method === "snapshot") {
          const box = { x: 900, y: config.screen.availHeight - 88 - 15, width: 10, height: 10 };
          return { url: "u", title: "t", tree: { ref: "r", role: "document", name: "t", children: [] }, elements: [{ ref: "z", role: "region", name: "z", box, focusable: false, editable: false }] };
        }
        return { ok: true };
      },
      close: async () => {},
    } as unknown as EngineClient;
    const sessions = createSessionManager({
      engineHost: {
        launch: async (opts) => ({ sessionId: "s", socketPath: opts.socketPath, pid: 1, client, cdp: null, exited: new Promise(() => {}), close: async () => {} }),
      },
      profiles: { get: async () => fakeProfile(), update: async () => fakeProfile() } as unknown as ProfileStore,
      deviceDb: { ...fakeDeviceDb, getConfig: () => config },
      proxyConfigFor: () => Promise.resolve(null),
      optionsFor: () => defaultProfileOptions(),
    });
    const session = await sessions.launch("p1");
    await session.automation.dropFiles("z", ["/tmp/a.png"]);
    const drop = calls.find((call) => call.method === "dropFiles")!.params as { path: Array<{ x: number; y: number }> };
    // The zone sits 10 px above the foot of the estimated page area, so the path starts on its bottom edge.
    expect(drop.path[0]!.x).toBeLessThanOrEqual(config.screen.availWidth);
    expect(drop.path[0]!.y).toBe(config.screen.availHeight - 88);
  });

  it.skipIf(process.platform === "win32")("refuses to launch when the socket folder has another owner", async () => {
    const runtimeDir = await mkdtemp(join(tmpdir(), "antidetect-sm-sock-"));
    try {
      await mkdir(join(runtimeDir, "antidetect-lw"), { mode: 0o700 });
      let launched = false;
      const sessions = createSessionManager({
        engineHost: {
          launch: async () => {
            launched = true;
            throw new Error("the engine must not start");
          },
        },
        profiles: { get: async () => fakeProfile(), update: async () => fakeProfile() } as unknown as ProfileStore,
        deviceDb: fakeDeviceDb,
        proxyConfigFor: () => Promise.resolve(null),
        optionsFor: () => defaultProfileOptions(),
        socketHost: { platform: "linux", uid: (process.getuid?.() ?? 0) + 1, runtimeDir, tmpDir: tmpdir() },
      });
      await expect(sessions.launch("p1")).rejects.toThrow(/antidetect-lw is owned by uid/);
      expect(launched).toBe(false);
    } finally {
      await rm(runtimeDir, { recursive: true, force: true });
    }
  });

  it("records the proxy exit country and latency at launch, so the tile shows them", async () => {
    const profile = { ...fakeProfile(), proxyId: "px1" };
    const engineHost: EngineHost = {
      launch: async (opts) => ({
        sessionId: "s",
        socketPath: opts.socketPath,
        pid: 1,
        client: { call: async () => ({}), close: async () => {} } as unknown as EngineClient,
        cdp: null,
        exited: new Promise(() => {}),
        close: async () => {},
      }),
    };
    const profiles = { get: async () => profile, update: async () => profile } as unknown as ProfileStore;
    let recorded: unknown;
    const sessions = createSessionManager({
      engineHost,
      profiles,
      deviceDb: fakeDeviceDb,
      proxyConfigFor: () => Promise.resolve({ type: "SOCKS5", host: "h", port: 1 }),
      optionsFor: () => defaultProfileOptions(),
      checkProxy: async () => ({ reachable: true, exitIp: "203.0.113.4", country: "US", latencyMs: 42 }),
      recordProxyCheck: (proxyId, exitIp, country, latencyMs) => {
        recorded = { proxyId, exitIp, country, latencyMs };
      },
    });
    await sessions.launch("p1");
    expect(recorded).toEqual({ proxyId: "px1", exitIp: "203.0.113.4", country: "US", latencyMs: 42 });
  });

  describe("launch locale and region", () => {
    interface RegionCase {
      options?: Partial<ProfileOptions>;
      timezoneOverride?: string;
      geoOverride?: { lat: number; lon: number };
      exitTimezone?: string | null;
      exitGeo?: { lat: number; lon: number };
    }

    function proxiedSetup(region: RegionCase) {
      const profile: BrowserProfile = {
        ...fakeProfile(),
        proxyId: "px1",
        timezoneOverride: region.timezoneOverride,
        geoOverride: region.geoOverride,
      };
      let captured: EngineLaunchOptions | undefined;
      const engineHost: EngineHost = {
        launch: async (opts) => {
          captured = opts;
          return {
            sessionId: "s",
            socketPath: opts.socketPath,
            pid: 1,
            client: { call: async () => ({}), close: async () => {} } as unknown as EngineClient,
            cdp: null,
            exited: new Promise(() => {}),
            close: async () => {},
          };
        },
      };
      const profiles = { get: async () => profile, update: async () => profile } as unknown as ProfileStore;
      const stored = sampleDesktopConfig();
      const intel: IpIntel | null = region.exitGeo
        ? {
            ip: "203.0.113.4",
            country: "JP",
            region: null,
            city: null,
            isp: null,
            org: null,
            asn: null,
            connection: "residential",
            vpn: null,
            proxy: false,
            tor: null,
            hosting: false,
            geo: region.exitGeo,
            sources: [{ name: "ip-api.com", ok: true }],
            checkedAt: "t",
          }
        : null;
      let recordedIntel: IpIntel | null | undefined;
      const sessions = createSessionManager({
        engineHost,
        profiles,
        deviceDb: { ...fakeDeviceDb, getConfig: () => stored },
        proxyConfigFor: () => Promise.resolve({ type: "HTTP", host: "h", port: 1, username: "u", password: "p" }),
        optionsFor: () => ({ ...defaultProfileOptions(), ...region.options }),
        checkProxy: async () => ({
          reachable: true,
          exitIp: "203.0.113.4",
          country: "JP",
          timezone: region.exitTimezone === undefined ? "Asia/Tokyo" : region.exitTimezone,
          intel,
        }),
        recordProxyCheck: (_proxyId, _exitIp, _country, _latencyMs, recorded) => {
          recordedIntel = recorded;
        },
      });
      return { sessions, stored, lastLaunch: () => captured!.deviceConfig, recordedIntel: () => recordedIntel };
    }

    it("applies the default UK English locale, its time zone and its capital, and keeps the stored device", async () => {
      const { sessions, stored, lastLaunch } = proxiedSetup({});
      const storedCopy = structuredClone(stored);
      await sessions.launch("p1");
      const config = lastLaunch();
      expect(config.locale).toBe("en-GB");
      expect(config.navigator.languages).toEqual(["en-GB", "en"]);
      expect(config.firstDayOfWeek).toBe(1);
      expect(config.timezone).toBe("Europe/London");
      expect(config.geolocation).toEqual({ latitude: 51.5072, longitude: -0.1276, accuracy: 20 });
      expect(stored).toEqual(storedCopy);
    });

    it("takes the exit time zone and location when the region source is the proxy, and records the intel", async () => {
      const exitGeo = { lat: 35.68, lon: 139.69 };
      const { sessions, lastLaunch, recordedIntel } = proxiedSetup({
        options: { locale: "de-DE", regionSource: "proxy" },
        exitGeo,
      });
      await sessions.launch("p1");
      expect(lastLaunch().locale).toBe("de-DE");
      expect(lastLaunch().navigator.languages).toEqual(["de-DE", "de", "en-US", "en"]);
      expect(lastLaunch().timezone).toBe("Asia/Tokyo");
      expect(lastLaunch().geolocation).toEqual({ latitude: 35.68, longitude: 139.69, accuracy: 20 });
      expect(recordedIntel()?.geo).toEqual(exitGeo);
    });

    it("falls back to the locale when the proxy check read no time zone and no location", async () => {
      const { sessions, lastLaunch } = proxiedSetup({
        options: { locale: "fr-FR", regionSource: "proxy" },
        exitTimezone: null,
      });
      await sessions.launch("p1");
      expect(lastLaunch().timezone).toBe("Europe/Paris");
      expect(lastLaunch().geolocation).toEqual({ latitude: 48.8566, longitude: 2.3522, accuracy: 20 });
    });

    it("keeps the manual overrides whatever the region source", async () => {
      const { sessions, lastLaunch } = proxiedSetup({
        options: { regionSource: "proxy" },
        timezoneOverride: "Europe/Paris",
        geoOverride: { lat: 1.5, lon: 2.5 },
        exitGeo: { lat: 35.68, lon: 139.69 },
      });
      await sessions.launch("p1");
      expect(lastLaunch().timezone).toBe("Europe/Paris");
      expect(lastLaunch().geolocation).toEqual({ latitude: 1.5, longitude: 2.5, accuracy: 10 });
    });

    it("keeps the device locale and the exit time zone for a profile with no locale", async () => {
      const { sessions, stored, lastLaunch } = proxiedSetup({ options: { locale: null } });
      await sessions.launch("p1");
      expect(lastLaunch().locale).toBe(stored.locale);
      expect(lastLaunch().navigator.languages).toEqual(stored.navigator.languages);
      expect(lastLaunch().timezone).toBe("Asia/Tokyo");
      expect(lastLaunch().geolocation).toBeUndefined();
    });

    it("keeps the device time zone for a profile with no locale when the check reads none", async () => {
      const { sessions, stored, lastLaunch } = proxiedSetup({ options: { locale: null }, exitTimezone: null });
      await sessions.launch("p1");
      expect(lastLaunch().timezone).toBe(stored.timezone);
    });

    it("refuses a launch with a locale that is not in the list", async () => {
      const { sessions } = proxiedSetup({ options: { locale: "xx-YY" } });
      await expect(sessions.launch("p1")).rejects.toThrow(/locale xx-YY is not in the locale list/);
    });
  });
});

describe("sessionManager launch guard", () => {
  it("answers 409 while a profile starts or runs, and launches again after it exits", async () => {
    const { sessions, exitEngine } = setup(defaultProfileOptions());
    const first = sessions.launch("p1");
    await expect(sessions.launch("p1")).rejects.toMatchObject({ statusCode: 409 });
    await first;
    await expect(sessions.launch("p1")).rejects.toMatchObject({ statusCode: 409 });

    exitEngine();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(sessions.tileStatus("p1")).toBe("idle");
    await expect(sessions.launch("p1")).resolves.toMatchObject({ sessionId: "fake-session-sm" });
  });

  it("stops the engine of a launch that ends after a stopAll, and answers 409 core_stopping", async () => {
    const { sessions, closes } = setup(defaultProfileOptions());
    const late = sessions.launch("p1");
    await sessions.stopAll();
    await expect(late).rejects.toMatchObject({ statusCode: 409, code: "core_stopping" });
    expect(closes()).toBe(1);
    expect(sessions.listActive()).toHaveLength(0);
    expect(sessions.tileStatus("p1")).toBe("idle");
    await expect(sessions.launch("p1")).resolves.toMatchObject({ sessionId: "fake-session-sm" });
  });

  it("waits in stopAll for a launch in flight, so its engine is stopped when stopAll resolves", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    let closes = 0;
    let reached = false;
    const engineHost: EngineHost = {
      launch: async (opts) => {
        reached = true;
        await gate;
        return {
          sessionId: "held-session",
          socketPath: opts.socketPath,
          pid: 322,
          client: { call: async () => ({}), close: async () => {} } as unknown as EngineClient,
          cdp: null,
          exited: new Promise(() => {}),
          close: async () => {
            closes += 1;
          },
        };
      },
    };
    const { sessions } = setup(defaultProfileOptions(), undefined, { engineHost });
    const late = sessions.launch("p1");
    const refused = expect(late).rejects.toMatchObject({ statusCode: 409, code: "core_stopping" });
    while (!reached) await new Promise((resolve) => setTimeout(resolve, 1));
    let stopped = false;
    const stopping = sessions.stopAll().then(() => {
      stopped = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(stopped).toBe(false);
    release();
    await stopping;
    expect(closes).toBe(1);
    await refused;
  });
});

describe("sessionManager profile folder held by a live engine", () => {
  let folder: string;
  let holder: ChildProcess | undefined;

  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), "antidetect-sm-lock-"));
  });

  afterEach(async () => {
    holder?.kill("SIGKILL");
    holder = undefined;
    await rm(folder, { recursive: true, force: true });
  });

  function lockedSetup() {
    const profile = { ...fakeProfile(), userDataDir: folder };
    const profiles = { get: async () => profile, update: async () => profile } as unknown as ProfileStore;
    return setup(defaultProfileOptions(), undefined, { profiles });
  }

  it("refuses a launch with 409 profile_folder_in_use while the lock names a live engine on the folder", async () => {
    holder = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)", "--", `--user-data-dir=${folder}`], { stdio: "ignore" });
    await symlink(`${hostname()}-${holder.pid}`, join(folder, "SingletonLock"));
    const { sessions, lastLaunch } = lockedSetup();
    await expect(sessions.launch("p1")).rejects.toMatchObject({ statusCode: 409, code: "profile_folder_in_use", fields: { pid: holder.pid } });
    expect(lastLaunch()).toBeUndefined();
    expect(sessions.tileStatus("p1")).toBe("idle");
  });

  it("launches over a lock whose process is gone or runs on another folder", async () => {
    const other = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)", "--", "--user-data-dir=/elsewhere"], { stdio: "ignore" });
    holder = other;
    await symlink(`${hostname()}-${other.pid}`, join(folder, "SingletonLock"));
    const { sessions } = lockedSetup();
    await expect(sessions.launch("p1")).resolves.toMatchObject({ sessionId: "fake-session-sm" });
    await sessions.stopAll();
    other.kill("SIGKILL");
    await new Promise((resolve) => other.once("exit", resolve));
    await expect(sessions.launch("p1")).resolves.toMatchObject({ sessionId: "fake-session-sm" });
  });
});

describe("sessionManager engine of a launch (engine-version-updates D12 to D14)", () => {
  function installed(version: string, path: string | null): InstalledEngine {
    return {
      version,
      major: Number(version.split(".")[0]),
      target: "linux-x64",
      source: "store",
      path,
      folder: null,
      stableDate: null,
      nextStableDate: null,
      installedAt: new Date(0).toISOString(),
      condition: "ok",
      problem: null,
    };
  }

  async function engineSetup(options: { profile: BrowserProfile; engineMajor: number | null; deviceDb?: DeviceDb; dataRoot?: string }) {
    const launches: EngineLaunchOptions[] = [];
    const fontSetEngines: (string | null)[] = [];
    const sessions = createSessionManager({
      engineHost: {
        launch: async (opts) => {
          launches.push(opts);
          return { sessionId: "s", socketPath: opts.socketPath, pid: 1, client: { call: async () => ({}), close: async () => {} } as unknown as EngineClient, exited: new Promise(() => {}), close: async () => {}, cdp: null };
        },
      },
      engines: staticEngineStore([installed("152.0.7977.54", "/data/engines/152.0.7977.54/chrome"), installed("141.0.7390.54", "/data/engines/141.0.7390.54/chrome")]),
      ...(options.dataRoot ? { dataRoot: options.dataRoot } : {}),
      fontSetFor: async (_config, _userDataDir, engine) => {
        fontSetEngines.push(engine.path);
        return null;
      },
      profiles: { get: async () => options.profile, update: async () => options.profile } as unknown as ProfileStore,
      deviceDb: options.deviceDb ?? fakeDeviceDb,
      proxyConfigFor: () => Promise.resolve(null),
      optionsFor: () => ({ ...defaultProfileOptions(), engineMajor: options.engineMajor }),
    });
    return { sessions, launches, fontSetEngines };
  }

  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-sm-engine-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("launches a catalog device on the pinned engine path with that engine's release fields", async () => {
    const device = deviceCatalog.find((item) => item.platform === "Linux" && !item.retired)!;
    const profile = { ...fakeProfile(), deviceProfileId: device.id, userDataDir: join(dir, "p1") };
    const empty: DeviceDb = { getConfig: () => null, getRow: () => null, listRows: () => [], close: () => {} };
    const { sessions, launches, fontSetEngines } = await engineSetup({ profile, engineMajor: 141, deviceDb: withCatalog(empty, deviceCatalog) });

    const session = await sessions.launch("p1");

    expect(session.engineVersion).toBe("141.0.7390.54");
    expect(launches[0]!.enginePath).toBe("/data/engines/141.0.7390.54/chrome");
    expect(fontSetEngines).toEqual(["/data/engines/141.0.7390.54/chrome"]);
    const config = launches[0]!.deviceConfig;
    expect(config.chromeVersion).toBe("141.0.7390.54");
    expect(config.navigator.userAgent).toBe(loadReleases().get(141)!.userAgent.Linux);
    expect(config.navigator.userAgentData.brands).toEqual(loadReleases().get(141)!.brands);
    expect(config.screen).toEqual(device.deviceConfig.screen);
  });

  it("takes no snapshot for an ephemeral profile on a newer major", async () => {
    const profile: BrowserProfile = { ...fakeProfile(), userDataDir: join(dir, "p1"), ephemeral: true };
    await mkdir(profile.userDataDir, { recursive: true });
    await writeFile(join(profile.userDataDir, "Last Version"), "141.0.7390.54");
    const { sessions } = await engineSetup({ profile, engineMajor: null, dataRoot: join(dir, "data") });
    expect((await sessions.launch("p1")).engineVersion).toBe("152.0.7977.54");
    expect(existsSync(join(dir, "data", "engine-snapshots"))).toBe(false);
  });

  it("fails the launch with 507 naming the path when the snapshot copy fails", async () => {
    const profile = { ...fakeProfile(), userDataDir: join(dir, "p1") };
    await mkdir(profile.userDataDir, { recursive: true });
    await writeFile(join(profile.userDataDir, "Last Version"), "141.0.7390.54");
    // A file where the data root should be: the snapshot folder cannot be made.
    await writeFile(join(dir, "data"), "not a folder");
    const { sessions, launches } = await engineSetup({ profile, engineMajor: null, dataRoot: join(dir, "data") });
    await expect(sessions.launch("p1")).rejects.toMatchObject({
      statusCode: 507,
      code: "engine_snapshot_failed",
      message: expect.stringMatching(/the engine snapshot of .*p1 to .*engine-snapshots\/p1\/141\.0\.7390\.54 failed: ENOTDIR/),
    });
    expect(launches).toEqual([]);
  });
});

// The team run lock gate (team-sharing spec 2.7): every launch passes it, and a
// stop or an engine exit reports its reason.
describe("sessionManager launch gate", () => {
  function recordingGate(refuse = false) {
    const calls: string[] = [];
    const gate: LaunchGate = {
      beforeLaunch: async (profileId) => {
        calls.push(`before ${profileId}`);
        if (refuse) throw new HttpError(409, "locked", { code: "locked_elsewhere" });
      },
      afterLaunch: (profileId, info) => void calls.push(`after ${profileId} ${info.pid} ${info.display} ${info.socketPath !== null}`),
      launchFailed: async (profileId) => void calls.push(`failed ${profileId}`),
      afterStop: (profileId, reason) => void calls.push(`stop ${profileId} ${reason}`),
    };
    return { gate, calls };
  }

  it("runs the gate around a launch and reports the stop reason", async () => {
    const { gate, calls } = recordingGate();
    const { sessions, exitEngine } = setup(defaultProfileOptions(), undefined, { launchGate: gate });
    await sessions.launch("p1", { display: "hidden" });
    await sessions.stop("p1", "takeover");
    await sessions.launch("p1");
    exitEngine();
    await new Promise((resolve) => setImmediate(resolve));
    expect(calls).toEqual([
      "before p1",
      "after p1 321 hidden true",
      "stop p1 takeover",
      "before p1",
      "after p1 321 visible true",
      "stop p1 engine_exit",
    ]);
  });

  it("starts no engine when the gate refuses, and frees the profile for the next launch", async () => {
    const { gate } = recordingGate(true);
    const { sessions, lastLaunch } = setup(defaultProfileOptions(), undefined, { launchGate: gate });
    await expect(sessions.launch("p1")).rejects.toMatchObject({ statusCode: 409, code: "locked_elsewhere" });
    expect(lastLaunch()).toBeUndefined();
    expect(sessions.tileStatus("p1")).toBe("idle");
    await expect(sessions.launch("p1")).rejects.toMatchObject({ code: "locked_elsewhere" });
  });

  it("calls launchFailed when the engine does not start after the gate passed", async () => {
    const { gate, calls } = recordingGate();
    const { sessions } = setup({ ...defaultProfileOptions(), tor: true }, undefined, { launchGate: gate });
    await expect(sessions.launch("p1")).rejects.toThrow(/TOR/);
    expect(calls).toEqual(["before p1", "failed p1"]);
  });
});

describe("sessionManager extensions (profile-extensions D1, R4, 2.10)", () => {
  function extensionSetup(
    extra: Partial<SessionManagerDeps>,
    launchResult: { removedExtensionData?: string[]; fail?: Error } = {},
  ): { sessions: ReturnType<typeof createSessionManager>; lastLaunch: () => EngineLaunchOptions | undefined } {
    const profile = fakeProfile();
    let captured: EngineLaunchOptions | undefined;
    const engineHost: EngineHost = {
      launch: async (opts) => {
        captured = opts;
        if (launchResult.fail) throw launchResult.fail;
        return {
          sessionId: "fake-session-ext",
          socketPath: opts.socketPath,
          pid: 322,
          client: { call: async () => ({}), close: async () => {} } as unknown as EngineClient,
          exited: new Promise(() => {}),
          close: async () => {},
          removedExtensionData: launchResult.removedExtensionData ?? [],
          cdp: null,
        };
      },
    };
    const profiles = { get: async () => profile, update: async () => profile } as unknown as ProfileStore;
    const sessions = createSessionManager({
      engineHost,
      profiles,
      deviceDb: fakeDeviceDb,
      proxyConfigFor: () => Promise.resolve(null),
      optionsFor: () => defaultProfileOptions(),
      ...extra,
    });
    return { sessions, lastLaunch: () => captured };
  }

  it("passes no extension and no data removal for a profile with no rows", async () => {
    const { sessions, lastLaunch } = extensionSetup({
      extensionsFor: async () => ({ folders: [], removeData: [], warnings: [] }),
    });
    const session = await sessions.launch("p1");
    expect(lastLaunch()!.extensions).toEqual([]);
    expect(lastLaunch()!.removeExtensionData).toEqual([]);
    expect(session.extensionFolders).toEqual([]);
    expect(session.warnings).toEqual([]);
  });

  it("passes empty lists when the core has no extension library", async () => {
    const { sessions, lastLaunch } = extensionSetup({});
    await sessions.launch("p1");
    expect(lastLaunch()!.extensions).toEqual([]);
    expect(lastLaunch()!.removeExtensionData).toEqual([]);
  });

  it("asks for the launch set with the launch engine's Chrome version and keeps its folders and warnings", async () => {
    const asked: Array<[string, string]> = [];
    const { sessions, lastLaunch } = extensionSetup({
      optionsFor: () => ({ ...defaultProfileOptions(), engineMajor: 141 }),
      extensionsFor: async (profileId, version) => {
        asked.push([profileId, version]);
        return { folders: ["/lib/a/1.0", "/lib/b/2.0"], removeData: ["c".repeat(32)], warnings: ["left out"] };
      },
    });
    const session = await sessions.launch("p1");
    expect(asked).toEqual([["p1", "141.0.7390.54"]]);
    expect(lastLaunch()!.extensions).toEqual(["/lib/a/1.0", "/lib/b/2.0"]);
    expect(lastLaunch()!.removeExtensionData).toEqual(["c".repeat(32)]);
    expect(session.extensionFolders).toEqual(["/lib/a/1.0", "/lib/b/2.0"]);
    expect(session.warnings).toEqual(["left out"]);
  });

  it("asks with the Latest engine's version for a profile on Latest", async () => {
    const asked: string[] = [];
    const { sessions } = extensionSetup({
      extensionsFor: async (_profileId, version) => {
        asked.push(version);
        return { folders: [], removeData: [], warnings: [] };
      },
    });
    await sessions.launch("p1");
    expect(asked).toEqual(["159.0.8154.58"]);
  });

  it("reports the ids the engine cleared after the launch", async () => {
    const cleared: Array<[string, string[]]> = [];
    const { sessions } = extensionSetup(
      {
        onRemovedExtensionData: async (profileId, ids) => {
          cleared.push([profileId, ids]);
        },
      },
      { removedExtensionData: ["c".repeat(32)] },
    );
    await sessions.launch("p1");
    expect(cleared).toEqual([["p1", ["c".repeat(32)]]]);
  });

  it("answers 422 with the path for a folder that holds a comma", async () => {
    const { sessions } = extensionSetup({}, { fail: new ExtensionPathError("/lib/a,b/1.0") });
    await expect(sessions.launch("p1")).rejects.toMatchObject({
      statusCode: 422,
      code: "extension_launch_refused",
      message: expect.stringContaining("/lib/a,b/1.0"),
    });
  });
});

// The profile hold of profile-backup-transfer spec 2.10.
describe("sessionManager hold", () => {
  it("keeps the delete message for a default hold and names the operation of a transfer hold", async () => {
    const { sessions } = setup(defaultProfileOptions());
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const deleting = sessions.whileIdle("p1", () => gate);
    expect(sessions.heldOperation?.("p1")).toBe("delete");
    await expect(sessions.launch("p1")).rejects.toThrow(/profile p1 is being deleted/);
    release();
    expect(await deleting).toBe(true);
    expect(sessions.heldOperation?.("p1")).toBeNull();

    let releaseExport!: () => void;
    const exportGate = new Promise<void>((resolve) => {
      releaseExport = resolve;
    });
    const exporting = sessions.whileIdle("p1", () => exportGate, "export");
    expect(await sessions.whileIdle("p1", async () => {}, "backup")).toBe(false);
    await expect(sessions.launch("p1")).rejects.toMatchObject({
      statusCode: 409,
      code: "profile_busy",
      fields: { operation: "export" },
    });
    releaseExport();
    await exporting;
    await expect(sessions.launch("p1")).resolves.toMatchObject({ profileId: "p1" });
  });

  it("refuses a launch while transfer_jobs holds a running job of the profile", async () => {
    let busy: "export" | "backup" | "restore" | null = "restore";
    const { sessions } = setup(defaultProfileOptions(), undefined, { transferBusy: () => busy });
    await expect(sessions.launch("p1")).rejects.toMatchObject({ code: "profile_busy", fields: { operation: "restore" } });
    busy = null;
    await expect(sessions.launch("p1")).resolves.toMatchObject({ profileId: "p1" });
  });

  it("reports the end of a session after a stop and after an engine exit", async () => {
    const ended: string[] = [];
    const exits: string[] = [];
    const { sessions, exitEngine } = setup(defaultProfileOptions(), undefined, {
      onSessionEnded: (profileId) => ended.push(profileId),
      onEngineExit: (profileId) => exits.push(profileId),
    });
    await sessions.launch("p1");
    await sessions.stop("p1");
    expect(ended).toEqual(["p1"]);
    expect(exits).toEqual([]);

    await sessions.launch("p1");
    exitEngine();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(ended).toEqual(["p1", "p1"]);
    expect(exits).toEqual(["p1"]);
  });
});

describe("sessionManager running record (stop-all-restore D2, D13)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  function recordSetup(): Setup & { log: string[] } {
    const log: string[] = [];
    const runningRecord = {
      add: (profileId: string) => log.push(`add ${profileId}`),
      setDisplay: (profileId: string, display: string) => log.push(`display ${profileId} ${display}`) > 0,
      remove: (profileId: string) => log.push(`remove ${profileId}`),
    };
    return { ...setup(defaultProfileOptions(), undefined, { runningRecord }), log };
  }

  it("D13: an engine exit while the core runs deletes the row after 3 s", async () => {
    const { sessions, exitEngine, log } = recordSetup();
    await sessions.launch("p1", { origin: "ui" });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    exitEngine();
    await vi.advanceTimersByTimeAsync(2999);
    expect(sessions.tileStatus("p1")).toBe("idle");
    expect(log).toEqual(["add p1"]);
    await vi.advanceTimersByTimeAsync(1);
    expect(log).toEqual(["add p1", "remove p1"]);
  });

  it("D13: an engine exit, then a core stop within 3 s, keeps the row", async () => {
    const { sessions, exitEngine, log } = recordSetup();
    await sessions.launch("p1", { origin: "ui" });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    exitEngine();
    await vi.advanceTimersByTimeAsync(2000);
    await sessions.stopAll();
    await vi.advanceTimersByTimeAsync(5000);
    expect(log).toEqual(["add p1"]);
  });

  it("D13: a UI launch during the grace keeps its fresh row", async () => {
    const { sessions, exitEngine, log } = recordSetup();
    await sessions.launch("p1", { origin: "ui" });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    exitEngine();
    await vi.advanceTimersByTimeAsync(1000);
    await sessions.launch("p1", { origin: "ui" });
    await vi.advanceTimersByTimeAsync(5000);
    expect(log).toEqual(["add p1", "add p1"]);
    expect(sessions.tileStatus("p1")).toBe("running");
  });

  it("D2: a launch with a stop-all count older than the current one answers 409 stopped_by_stop_all", async () => {
    const { sessions } = recordSetup();
    const epoch = sessions.stopAllEpoch!();
    sessions.beginStopAll!();
    await expect(sessions.launch("p1", { stopAllEpoch: epoch })).rejects.toMatchObject({ statusCode: 409, code: "stopped_by_stop_all" });
    expect(sessions.tileStatus("p1")).toBe("idle");
    await expect(sessions.launch("p1", { stopAllEpoch: sessions.stopAllEpoch!() })).resolves.toMatchObject({ profileId: "p1" });
  });
});
