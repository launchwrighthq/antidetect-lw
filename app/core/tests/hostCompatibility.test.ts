// Host compatibility (hardware-leaks spec 2.9, D5, D9, A4). The capability record
// in fixtures/host-swiftshader.json is a probe of the engine on Linux with
// SwiftShader (MAX_TEXTURE_SIZE 8192), and fixtures/host-linux-hybrid.json a
// synthetic record of both Linux backends. The probe
// runner is injected, and a temporary file stands in for the engine binary, so
// no browser starts.

import { mkdir, mkdtemp, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { DeviceConfig } from "@antidetect/contracts";
import { sampleDesktopConfig, sampleMobileConfig } from "@antidetect/fake-engine";
import { openDatabase, SqliteProfileStore, type Db } from "@antidetect/profiles";
import { createInMemoryKeychain, type ProviderClient, type ProxyChecker } from "@antidetect/proxy";
import { createToolDispatcher } from "@antidetect/mcp";
import {
  CoreApi,
  HostCapabilityStore,
  ProfileOptionsStore,
  ProxyStore,
  SelfTestStore,
  SettingsStore,
  HOST_PROBE_VERSION,
  createEngineCompatibility,
  createHostCompatibility,
  openEngineStore,
  staticEngineStore,
  createProxyControl,
  deviceFit,
  profileNameReader,
  resolveConfig,
  sessionResolver,
  settingsDefaults,
  type CoreContext,
  type DeviceDb,
  type DeviceRow,
  type HostCapabilities,
  type SessionManager,
} from "../src/index.ts";
import { randomDeviceId } from "../src/deviceCatalog.ts";
import { readHostFixture, sameOnEveryBackend } from "./support/hostRecords.ts";
import { installTestEngine } from "./support/coreHarness.ts";

const swiftshader = sameOnEveryBackend(await readHostFixture("host-swiftshader"));
const hybrid = await readHostFixture("host-linux-hybrid");
const ALL_KEYS = new Set(["windows-11", "android-15", "ubuntu-24.04"]);

function windowsConfig(): DeviceConfig {
  const base = sampleDesktopConfig();
  const userAgentData = { ...base.navigator.userAgentData, platform: "Windows", platformVersion: "15.0.0" };
  return {
    ...base,
    navigator: { ...base.navigator, userAgentData },
    webgl: {
      ...base.webgl,
      parameters: { MAX_TEXTURE_SIZE: 8192, MAX_VIEWPORT_DIMS: [8192, 8192], VERSION: "WebGL 1.0" },
      extensions: swiftshader.webgl!.extensions.slice(0, 5),
    },
  };
}

function withTexture(config: DeviceConfig, size: number): DeviceConfig {
  return { ...config, webgl: { ...config.webgl, parameters: { ...config.webgl.parameters, MAX_TEXTURE_SIZE: size } } };
}

describe("deviceFit on the recorded SwiftShader host", () => {
  const host = { capabilities: swiftshader, problem: null, fontKeys: ALL_KEYS };

  it("names no shortfall for a device whose claims fit the host", () => {
    expect(deviceFit(windowsConfig(), host)).toEqual({ shortfalls: [] });
  });

  it("names a 16384 texture claim above the 8192 host", () => {
    expect(deviceFit(withTexture(windowsConfig(), 16384), host)).toEqual({
      shortfalls: ["WebGL MAX_TEXTURE_SIZE 16384 exceeds the host 8192"],
    });
  });

  it("treats a config with no webgl block as no WebGL claim", () => {
    const { webgl: _webgl, ...rest } = windowsConfig();
    expect(deviceFit(rest as DeviceConfig, host)).toEqual({ shortfalls: [] });
    const partial = windowsConfig();
    partial.webgl2 = {} as NonNullable<DeviceConfig["webgl2"]>;
    partial.webgpu = { info: partial.webgpu?.info } as NonNullable<DeviceConfig["webgpu"]>;
    expect(deviceFit(partial, host)).toEqual({ shortfalls: [] });
  });

  it("names a missing extension, a range outside the host and a WebGL2 limit", () => {
    const config = windowsConfig();
    config.webgl.extensions = [...config.webgl.extensions, "WEBGL_polygon_mode_missing"];
    config.webgl.parameters.ALIASED_POINT_SIZE_RANGE = [1, 4096];
    config.webgl2 = { parameters: { MAX_3D_TEXTURE_SIZE: 4096 }, extensions: [] };
    expect(deviceFit(config, host).shortfalls).toEqual([
      "WebGL ALIASED_POINT_SIZE_RANGE [1,4096] exceeds the host [1,1023]",
      "WebGL extension WEBGL_polygon_mode_missing is missing on the host",
      "WebGL2 MAX_3D_TEXTURE_SIZE 4096 exceeds the host 2048",
    ]);
  });

  it("checks WebGPU features, max limits and min alignments", () => {
    const config = windowsConfig();
    config.webgpu = {
      info: { vendor: "nvidia", architecture: "ampere", device: "", description: "" },
      features: ["shader-f16-missing"],
      limits: { maxTextureDimension2D: 16384, minUniformBufferOffsetAlignment: 1 },
    };
    expect(deviceFit(config, host).shortfalls).toEqual([
      "WebGPU feature shader-f16-missing is missing on the host",
      `WebGPU limit maxTextureDimension2D 16384 exceeds the host ${swiftshader.webgpu!.limits.maxTextureDimension2D}`,
      `WebGPU limit minUniformBufferOffsetAlignment 1 is below the host ${swiftshader.webgpu!.limits.minUniformBufferOffsetAlignment}`,
    ]);
    expect(deviceFit(config, { ...host, capabilities: sameOnEveryBackend({ ...swiftshader, webgpu: null }) }).shortfalls).toContain(
      "WebGPU has no adapter on the host",
    );
  });

  it("names an OS the font store lacks and an OS with no profile", () => {
    expect(deviceFit(windowsConfig(), { ...host, fontKeys: new Set() }).shortfalls).toEqual([
      "the font store has no windows-11 fonts",
    ]);
    const ios = windowsConfig();
    ios.navigator.userAgentData = { ...ios.navigator.userAgentData, platform: "iOS", platformVersion: "18.0.0" };
    expect(deviceFit(ios, host).shortfalls).toEqual(["no OS profile exists for iOS 18.0.0"]);
  });
});

describe("the GPU backend of a launch on the recorded two-backend host", () => {
  // The default backend (ANGLE on GL ES) reads 16384 and has ASTC; the vulkan
  // backend (ANGLE on Vulkan) reads 32768 and has no ASTC.
  const ASTC = "WEBGL_compressed_texture_astc";
  const host = { capabilities: hybrid, problem: null, fontKeys: ALL_KEYS, platform: "linux" as const };

  function claiming(webgpu: boolean): DeviceConfig {
    const config = withTexture(windowsConfig(), 32768);
    config.webgl.extensions = [ASTC];
    if (webgpu) config.webgpu = { info: { vendor: "nvidia", architecture: "ampere", device: "", description: "" }, features: [], limits: {} };
    else delete config.webgpu;
    return config;
  }

  it("records each backend with its own lists", () => {
    expect(hybrid.webgl!.parameters.MAX_TEXTURE_SIZE).toBe(16384);
    expect(hybrid.webgl!.extensions).toContain(ASTC);
    expect(hybrid.vulkan!.webgl!.parameters.MAX_TEXTURE_SIZE).toBe(32768);
    expect(hybrid.vulkan!.webgl!.extensions).not.toContain(ASTC);
    expect(hybrid.vulkan!.webgl2!.extensions).not.toContain("WEBGL_clip_cull_distance");
    expect(hybrid.vulkan!.webgpu!.info).toMatchObject({ vendor: "nvidia", isFallbackAdapter: false });
  });

  it("compares a device without webgpu with the default backend", () => {
    expect(deviceFit(claiming(false), host).shortfalls).toEqual(["WebGL MAX_TEXTURE_SIZE 32768 exceeds the host 16384"]);
  });

  it("compares a device with webgpu with the vulkan backend on Linux only", () => {
    expect(deviceFit(claiming(true), host).shortfalls).toEqual([`WebGL extension ${ASTC} is missing on the host`]);
    const windowsRecord: HostCapabilities = { ...hybrid, vulkan: undefined };
    expect(deviceFit(claiming(true), { ...host, capabilities: windowsRecord, platform: "win32" }).shortfalls).toEqual([
      "WebGL MAX_TEXTURE_SIZE 32768 exceeds the host 16384",
      "WebGPU has no adapter on the host",
    ]);
  });

  it("refuses a Linux record with no vulkan backend for a device with webgpu", () => {
    expect(() => deviceFit(claiming(true), { ...host, capabilities: { ...hybrid, vulkan: undefined } })).toThrow(
      /no vulkan backend/,
    );
  });
});

describe("createEngineCompatibility (engine-version-updates R2)", () => {
  let dir: string;
  let db: Db;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-engines-host-"));
    db = openDatabase(join(dir, "app.db"));
  });

  afterEach(async () => {
    db.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("probes each installed engine once and answers for the Latest one", async () => {
    const storeDir = join(dir, "engines");
    const older = await installTestEngine(storeDir, "141.0.7390.54");
    const newer = await installTestEngine(storeDir, "152.0.7977.54");
    const engines = await openEngineStore({ dir: storeDir, releaseMajors: [141, 152], fakeWhenEmpty: true });
    const probed: string[] = [];
    const compatibility = createEngineCompatibility({
      engines,
      engineArgs: [],
      store: new HostCapabilityStore(db),
      fontStoreDir: join(dir, "fonts"),
      probe: async (enginePath) => {
        probed.push(enginePath);
        return enginePath === newer ? hybrid : swiftshader;
      },
    });

    await compatibility.probeAll();
    await compatibility.probeAll();
    expect(probed.sort()).toEqual([older, newer].sort());
    const rows = db.prepare("SELECT engine_path FROM host_capabilities ORDER BY engine_path").all() as { engine_path: string }[];
    expect(rows.map((row) => row.engine_path)).toEqual([older, newer].sort());
    expect((await compatibility.state()).capabilities).toEqual(hybrid);
  });

  it("backs every device while the Latest engine is the fake one", async () => {
    const engines = await openEngineStore({ dir: join(dir, "engines"), releaseMajors: [141, 152], fakeWhenEmpty: true });
    const compatibility = createEngineCompatibility({
      engines,
      engineArgs: [],
      store: new HostCapabilityStore(db),
      fontStoreDir: join(dir, "fonts"),
      probe: async () => {
        throw new Error("the fake engine takes no probe");
      },
    });
    expect(await compatibility.probeAll()).toEqual([]);
    expect((await compatibility.fitter())(sampleDesktopConfig())).toEqual({ shortfalls: [] });
  });
});

describe("createHostCompatibility", () => {
  let dir: string;
  let db: Db;
  let enginePath: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-host-"));
    db = openDatabase(join(dir, "app.db"));
    enginePath = join(dir, "fake-engine");
    await writeFile(enginePath, "engine build 1");
    await mkdir(join(dir, "fonts", "windows-11"), { recursive: true });
    await writeFile(join(dir, "fonts", "windows-11", "manifest.json"), JSON.stringify({ osKey: "windows-11", files: [] }));
  });

  afterEach(async () => {
    db.close();
    await rm(dir, { recursive: true, force: true });
  });

  async function engineKey() {
    const info = await stat(enginePath);
    return { path: enginePath, mtimeMs: Math.trunc(info.mtimeMs), size: info.size };
  }

  function compatibility(probe: () => Promise<HostCapabilities>) {
    return createHostCompatibility({
      enginePath,
      engineArgs: ["--no-sandbox"],
      store: new HostCapabilityStore(db),
      fontStoreDir: join(dir, "fonts"),
      probe,
    });
  }

  it("probes a binary once, stores the record and probes again after a rebuild", async () => {
    let probes = 0;
    const probe = async () => {
      probes += 1;
      return swiftshader;
    };
    const first = compatibility(probe);
    await Promise.all([first.state(), first.state()]);
    expect(probes).toBe(1);

    // A second core start reads the stored record.
    expect((await compatibility(probe).state()).capabilities).toEqual(swiftshader);
    expect(probes).toBe(1);

    await writeFile(enginePath, "engine build 2, longer");
    await utimes(enginePath, new Date(), new Date(Date.now() + 5000));
    await compatibility(probe).state();
    expect(probes).toBe(2);
    expect((db.prepare("SELECT COUNT(*) AS n FROM host_capabilities").get() as { n: number }).n).toBe(1);
  });

  it("probes again over a record of an older probe version, which has no adapter info", async () => {
    let probes = 0;
    const probe = async () => {
      probes += 1;
      return swiftshader;
    };
    await compatibility(probe).state();
    db.prepare("UPDATE host_capabilities SET capabilities_json = ?").run(JSON.stringify({ ...swiftshader, webgpu: null }));
    expect(new HostCapabilityStore(db).get(await engineKey())?.probeVersion).toBe(1);

    expect((await compatibility(probe).state()).capabilities?.webgpu?.info?.isFallbackAdapter).toBe(true);
    expect(probes).toBe(2);
    expect(new HostCapabilityStore(db).get(await engineKey())?.probeVersion).toBe(HOST_PROBE_VERSION);
  });

  it("stores and reads the record of every backend", async () => {
    await compatibility(async () => hybrid).state();
    const stored = new HostCapabilityStore(db).get(await engineKey());
    expect(stored?.probeVersion).toBe(HOST_PROBE_VERSION);
    expect(stored?.capabilities).toEqual(hybrid);
  });

  it("turns a failed probe into a shortfall on every device", async () => {
    const failing = compatibility(async () => {
      throw new Error("engine exited during the host probe: code 1");
    });
    const fit = await failing.fitter();
    expect(fit(windowsConfig()).shortfalls).toEqual([
      `the host GPU capabilities are unknown: the probe of ${enginePath} failed (engine exited during the host probe: code 1); restart the core to probe again`,
    ]);
  });

  it("reads the font store inventory at each fit", async () => {
    const compat = compatibility(async () => swiftshader);
    expect((await compat.fitter())(windowsConfig()).shortfalls).toEqual([]);
    await rm(join(dir, "fonts", "windows-11"), { recursive: true });
    expect((await compat.fitter())(windowsConfig()).shortfalls).toEqual(["the font store has no windows-11 fonts"]);
  });
});

describe("the random pool and the device list on the SwiftShader host", () => {
  let dir: string;
  let db: Db;
  let api: CoreApi;

  const rows: DeviceRow[] = [
    row("fits-8192", withTexture(windowsConfig(), 8192)),
    row("needs-16384", withTexture(windowsConfig(), 16384)),
    row("android-no-fonts", sampleMobileConfig()),
    row("fits-no-profiles", withTexture(windowsConfig(), 8192), false),
  ];

  function row(id: string, config: DeviceConfig, complete = true): DeviceRow {
    return {
      id,
      deviceClass: config.navigator.userAgentData.mobile ? "android-phone" : "windows-desktop",
      os: config.navigator.userAgentData.platform,
      chromeVersion: config.chromeVersion,
      validVersionMin: config.chromeVersion,
      validVersionMax: config.chromeVersion,
      source: "import",
      collectedAt: new Date().toISOString(),
      needsVersionBump: false,
      complete,
      config,
    };
  }

  const deviceDb: DeviceDb = {
    getConfig: (id) => rows.find((entry) => entry.id === id)?.config ?? null,
    getRow: (id) => rows.find((entry) => entry.id === id) ?? null,
    listRows: () => rows,
    close: () => {},
  };

  const stubSessions = { tileStatus: () => "idle", get: () => undefined, stop: async () => {} } as unknown as SessionManager;
  const unusedChecker = {} as ProxyChecker;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-pool-"));
    db = openDatabase(join(dir, "app.db"));
    await writeFile(join(dir, "engine"), "engine");
    await mkdir(join(dir, "fonts", "windows-11"), { recursive: true });
    await writeFile(join(dir, "fonts", "windows-11", "manifest.json"), JSON.stringify({ osKey: "windows-11", files: [] }));
    const config = resolveConfig({ dataDir: dir });
    const keychain = createInMemoryKeychain();
    const profiles = new SqliteProfileStore({ db, dataRoot: dir });
    const proxyStore = new ProxyStore(db, keychain);
    const context: CoreContext = {
      profiles,
      profileOptions: new ProfileOptionsStore(db),
      deviceDb,
      proxyStore,
      settings: new SettingsStore(db, config, settingsDefaults),
      selfTest: new SelfTestStore(db, profiles, deviceDb),
      sessions: stubSessions,
      tools: createToolDispatcher(sessionResolver({ sessions: stubSessions, profileNames: profileNameReader(db), engine: "fake" })),
      proxyChecker: unusedChecker,
      providerClient: {} as ProviderClient,
      keychain,
      engines: staticEngineStore([]),
      dataRoot: dir,
      ...createProxyControl({
        db,
        keychain,
        proxyStore,
        checker: unusedChecker,
        identityFor: async () => ({ userAgent: "Mozilla/5.0 (test)", acceptLanguage: "en-US" }),
      }),
      hostCompatibility: createHostCompatibility({
        enginePath: join(dir, "engine"),
        engineArgs: [],
        store: new HostCapabilityStore(db),
        fontStoreDir: config.fontStoreDir,
        probe: async () => swiftshader,
      }),
    };
    api = new CoreApi(context);
  });

  afterEach(async () => {
    db.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("lists every device with its shortfalls as information", async () => {
    const devices = await api.listDevices({});
    expect(devices.map((device) => [device.id, device.shortfalls])).toEqual([
      ["fits-8192", []],
      ["needs-16384", ["WebGL MAX_TEXTURE_SIZE 16384 exceeds the host 8192"]],
      ["android-no-fonts", expect.arrayContaining(["the font store has no android-15 fonts"])],
      ["fits-no-profiles", []],
    ]);
    expect(devices.map((device) => device.complete)).toEqual([true, true, true, false]);
    expect(devices.some((device) => "runnable" in device)).toBe(false);
    expect((await api.getDevice("needs-16384")).shortfalls).toEqual(["WebGL MAX_TEXTURE_SIZE 16384 exceeds the host 8192"]);
  });

  it("draws a name-only profile from every complete device, whatever its shortfalls", async () => {
    const drawn = new Set<string>();
    for (let index = 0; index < 60; index += 1) {
      const summary = await api.createProfile({ name: `Pool-${index}` });
      drawn.add((await api.getProfile(summary.id)).deviceProfileId);
    }
    expect([...drawn].sort()).toEqual(["android-no-fonts", "fits-8192", "needs-16384"]);
  });

  it("keeps the whole pool when the font store is empty", async () => {
    await rm(join(dir, "fonts"), { recursive: true });
    const summary = await api.createProfile({ name: "No fonts" });
    expect(["android-no-fonts", "fits-8192", "needs-16384"]).toContain((await api.getProfile(summary.id)).deviceProfileId);
  });

  it("binds an explicit pick of a device with shortfalls", async () => {
    const summary = await api.createProfile({ name: "Picked", deviceProfileId: "needs-16384" });
    expect((await api.getProfile(summary.id)).deviceProfileId).toBe("needs-16384");
  });

  it("refuses a name-only profile when no device is complete", () => {
    const incomplete: DeviceDb = { ...deviceDb, listRows: () => rows.filter((entry) => !entry.complete) };
    expect(randomDeviceId(incomplete)).toBeNull();
  });
});
