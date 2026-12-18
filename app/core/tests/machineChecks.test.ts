// The machine checks of the status bar (hardware-leaks spec 2.9, D9, A4, R7).
// fixtures/host-swiftshader.json is a real probe record of the SwiftShader
// host. The font store is a temporary folder with sfnt headers only: the check
// reads the table directory, not the glyphs.

import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { DeviceConfig, MachineCheck } from "@antidetect/contracts";
import { gpuKey, loadProfiles, type CatalogProfiles } from "@antidetect/device-catalog";
import { sampleDesktopConfig } from "@antidetect/fake-engine";
import {
  CoreApi,
  buildHttpApi,
  createMachineChecks,
  type CoreContext,
  type DeviceDb,
  type DeviceRow,
  type HostCapabilities,
  type HostCompatibility,
  type HostState,
} from "../src/index.ts";
import type { InstalledEngine } from "../src/engineStore.ts";
import { readHostFixture, sameOnEveryBackend } from "./support/hostRecords.ts";

const recorded = await readHostFixture("host-swiftshader");
const swiftshader = sameOnEveryBackend(recorded);
const gpuHost: HostCapabilities = sameOnEveryBackend({
  ...recorded,
  webgpu: { ...recorded.webgpu!, info: { vendor: "nvidia", architecture: "ampere", description: "", isFallbackAdapter: false } },
});
const FONTS = ["Arial", "Calibri", "Segoe UI", "Tahoma", "Times New Roman", "Verdana"];

function windowsConfig(texture = 8192): DeviceConfig {
  const base = sampleDesktopConfig();
  const userAgentData = { ...base.navigator.userAgentData, platform: "Windows", platformVersion: "15.0.0" };
  return {
    ...base,
    navigator: { ...base.navigator, userAgentData },
    fonts: [...FONTS],
    emojiFamily: undefined,
    webgl: { ...base.webgl, parameters: { MAX_TEXTURE_SIZE: texture }, extensions: swiftshader.webgl!.extensions.slice(0, 5) },
    webgl2: undefined,
    webgpu: undefined,
  };
}

function withWebgpu(config: DeviceConfig): DeviceConfig {
  return {
    ...config,
    webgpu: {
      info: { vendor: "nvidia", architecture: "lovelace", device: "", description: "" },
      features: ["shader-f16"],
      limits: { maxTextureDimension2D: 16384 },
    },
  };
}

function row(id: string, config: DeviceConfig, complete = true): DeviceRow {
  const version = config.chromeVersion;
  return {
    id,
    deviceClass: "windows-desktop",
    os: "Windows",
    chromeVersion: version,
    validVersionMin: version,
    validVersionMax: version,
    source: "import",
    collectedAt: "2026-11-20T00:00:00.000Z",
    needsVersionBump: false,
    complete,
    config,
  };
}

function deviceDb(rows: DeviceRow[]): DeviceDb {
  return {
    getConfig: (id) => rows.find((entry) => entry.id === id)?.config ?? null,
    getRow: (id) => rows.find((entry) => entry.id === id) ?? null,
    listRows: () => rows,
    close: () => {},
  };
}

// An sfnt file, or a collection of two faces, whose table directory holds tags.
function sfnt(tags: string[], collection = false): Buffer {
  const face = Buffer.alloc(12 + 16 * tags.length);
  face.writeUInt32BE(0x00010000, 0);
  face.writeUInt16BE(tags.length, 4);
  tags.forEach((tag, index) => face.write(tag, 12 + 16 * index, "latin1"));
  if (!collection) return face;
  const header = Buffer.alloc(20);
  header.write("ttcf", 0, "latin1");
  header.writeUInt32BE(2, 8);
  header.writeUInt32BE(20, 12);
  header.writeUInt32BE(20 + face.length, 16);
  return Buffer.concat([header, face, face]);
}

function host(capabilities: HostCapabilities | null, problem: string | null = null): HostCompatibility {
  const state: HostState = { capabilities, problem };
  return { state: async () => state, fitter: async () => () => ({ shortfalls: [] }) };
}

function byId(checks: MachineCheck[], id: MachineCheck["id"]): MachineCheck {
  return checks.find((check) => check.id === id)!;
}

describe("machine checks", () => {
  let dir: string;
  let fontDir: string;
  let profiles: CatalogProfiles;

  async function writeManifest(osKey: string, files: Array<{ file: string; families: string[]; tags: string[]; collection?: boolean }>) {
    await mkdir(join(fontDir, osKey), { recursive: true });
    for (const entry of files) await writeFile(join(fontDir, osKey, entry.file), sfnt(entry.tags, entry.collection));
    const manifest = { osKey, files: files.map(({ file, families }) => ({ file, families })), aliases: {} };
    await writeFile(join(fontDir, osKey, "manifest.json"), JSON.stringify(manifest));
  }

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-checks-"));
    fontDir = join(dir, "fonts");
    await writeManifest("windows-11", [{ file: "all.ttf", families: FONTS, tags: ["cmap", "glyf", "head"] }]);
    const renderer = windowsConfig().webgl.unmaskedRenderer;
    profiles = {
      osKeys: loadProfiles().osKeys,
      os: new Map([["windows-11", {}]]),
      gpu: new Map([[gpuKey(renderer), {}]]),
    } as unknown as CatalogProfiles;
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  function report(rows: DeviceRow[], compatibility: HostCompatibility | null) {
    return createMachineChecks({ hostCompatibility: compatibility, fontStoreDir: fontDir, deviceDb: deviceDb(rows), profiles }).report();
  }

  it("passes all six checks on a machine that backs every claim", async () => {
    const result = await report([row("fits", windowsConfig())], host(gpuHost));
    expect(result.checks.map((check) => [check.id, check.pass])).toEqual([
      ["engine", true],
      ["webgl-limits", true],
      ["webgl-extensions", true],
      ["webgpu", true],
      ["fonts", true],
      ["device-data", true],
    ]);
    expect(result.browserVersion).toBe("Chrome/141.0.7390.54");
    expect(result.completeDevices).toBe(1);
    expect(result.checks.every((check) => check.title.length > 0 && check.explanation.length > 0)).toBe(true);
  });

  it("names each WebGL shortfall with its device count and what a page reads instead", async () => {
    const extra = windowsConfig(16384);
    extra.webgl.extensions = [...extra.webgl.extensions, "WEBGL_missing_here"];
    const rows = [row("a", windowsConfig(16384)), row("b", extra), row("c", windowsConfig(32768)), row("fits", windowsConfig())];
    const checks = (await report(rows, host(swiftshader))).checks;

    expect(byId(checks, "webgl-limits")).toMatchObject({
      pass: false,
      shortfalls: [
        {
          what: "WebGL MAX_TEXTURE_SIZE: devices claim up to 32768, this machine has 8192",
          devices: 3,
          instead: "Pages read the claimed values; the real limit stays 8192.",
        },
      ],
    });
    expect(byId(checks, "webgl-extensions").shortfalls).toEqual([
      {
        what: "WebGL extension WEBGL_missing_here",
        devices: 1,
        instead: "Pages do not find it in getSupportedExtensions(), and getExtension() returns null.",
      },
    ]);
  });

  it("fails WebGPU on the SwiftShader fallback adapter and names the claimed limits and features", async () => {
    const rows = [row("gpu", withWebgpu(windowsConfig())), row("plain", windowsConfig())];
    const webgpu = byId((await report(rows, host(swiftshader))).checks, "webgpu");

    expect(webgpu.pass).toBe(false);
    expect(webgpu.shortfalls[0]).toEqual({
      what: "WebGPU runs on the software fallback adapter (SwiftShader), not on a GPU",
      devices: 1,
      instead: "Pages read the claimed adapter. WebGPU work runs on the CPU, slower than on a real GPU.",
    });
    expect(webgpu.shortfalls.slice(1).map((shortfall) => [shortfall.what, shortfall.instead])).toEqual([
      ["WebGPU feature shader-f16", "Pages read it in adapter.features, but a requestDevice() that requires it fails."],
      [
        "WebGPU limit maxTextureDimension2D: devices claim 16384, this machine has 8192",
        "Pages read the claimed 16384; the real limit stays 8192.",
      ],
    ]);
  });

  it("compares each device with the record of the backend that its Linux launch uses", async () => {
    const hybrid = await readHostFixture("host-linux-hybrid");
    const astc = (webgpu: boolean) => {
      const config = windowsConfig(32768);
      config.webgl.extensions = ["WEBGL_compressed_texture_astc"];
      if (!webgpu) return config;
      const withAdapter = withWebgpu(config);
      withAdapter.webgpu = { ...withAdapter.webgpu!, features: [], limits: { maxTextureDimension2D: 16384 } };
      return withAdapter;
    };
    const rows = [row("vulkan-a", astc(true)), row("vulkan-b", astc(true)), row("gl", astc(false))];
    const checks = (
      await createMachineChecks({ hostCompatibility: host(hybrid), fontStoreDir: fontDir, deviceDb: deviceDb(rows), profiles, platform: "linux" }).report()
    ).checks;

    expect(byId(checks, "webgl-extensions").shortfalls.map((shortfall) => [shortfall.what, shortfall.devices])).toEqual([
      ["WebGL extension WEBGL_compressed_texture_astc", 2],
    ]);
    expect(byId(checks, "webgl-limits").shortfalls.map((shortfall) => [shortfall.what, shortfall.devices])).toEqual([
      ["WebGL MAX_TEXTURE_SIZE: devices claim 32768, this machine has 16384", 1],
    ]);
    expect(byId(checks, "webgpu").pass).toBe(true);
  });

  it("passes WebGPU on a real GPU adapter that meets the claims", async () => {
    const config = withWebgpu(windowsConfig());
    config.webgpu = { ...config.webgpu!, features: [], limits: { maxTextureDimension2D: 8192 } };
    expect(byId((await report([row("gpu", config)], host(gpuHost))).checks, "webgpu").pass).toBe(true);
  });

  it("fails Fonts for a missing OS folder, a family with no file and a file the engine cannot draw", async () => {
    await writeManifest("windows-11", [
      { file: "most.ttf", families: ["Arial", "Calibri", "Segoe UI", "Times New Roman"], tags: ["cmap", "glyf", "head"] },
      { file: "PingFangUI.ttc", families: ["Verdana"], tags: ["cmap", "head", "hvgl"], collection: true },
    ]);
    const mac = windowsConfig();
    mac.navigator.userAgentData = { ...mac.navigator.userAgentData, platform: "macOS", platformVersion: "15.0.0" };
    const fonts = byId((await report([row("win", windowsConfig()), row("mac", mac)], host(gpuHost))).checks, "fonts");

    expect(fonts.pass).toBe(false);
    expect(fonts.shortfalls.map((shortfall) => [shortfall.what, shortfall.devices])).toEqual([
      ["macos-15: the font store has no folder for this OS", 1],
      ["windows-11: no file for Tahoma", 1],
      ["windows-11: Verdana: PingFangUI.ttc has no outlines the engine can draw", 1],
    ]);
    expect(fonts.shortfalls[1]!.instead).toBe("Pages that test these families find them missing. The real device has them.");
  });

  it("fails Device data for a device with no GPU profile, and keeps it out of the complete count", async () => {
    const unknown = windowsConfig();
    unknown.webgl = { ...unknown.webgl, unmaskedRenderer: "ANGLE (Unknown, Unmeasured GPU, D3D11)" };
    const result = await report([row("fits", windowsConfig()), row("unknown", unknown, false)], host(gpuHost));

    expect(result.completeDevices).toBe(1);
    expect(byId(result.checks, "device-data")).toMatchObject({
      pass: false,
      shortfalls: [{ what: "No GPU profile for ANGLE (Unknown, Unmeasured GPU, D3D11)", devices: 1 }],
    });
  });

  it("fails the engine and every GPU check when the probe failed, and still reads the font store", async () => {
    const checks = (await report([row("fits", windowsConfig())], host(null, "the probe of /engine failed (exit 1)"))).checks;

    expect(byId(checks, "engine")).toMatchObject({ pass: false, shortfalls: [{ what: "the probe of /engine failed (exit 1)", devices: 1 }] });
    for (const id of ["webgl-limits", "webgl-extensions", "webgpu"] as const) {
      expect(byId(checks, id)).toMatchObject({ pass: false, shortfalls: [{ what: "No capability record for this engine binary" }] });
    }
    expect(byId(checks, "fonts").pass).toBe(true);
  });

  it("fails the engine check on the fake engine", async () => {
    const engine = byId((await report([row("fits", windowsConfig())], null)).checks, "engine");
    expect(engine.pass).toBe(false);
    expect(engine.explanation).toMatch(/fake test engine/);
  });

  it("fails the engine check when the Latest engine is behind stable: 15 days after the next stable date, not 13", async () => {
    const latest: InstalledEngine = {
      version: "158.0.8127.36",
      major: 158,
      target: "linux-x64",
      source: "store",
      path: "/engines/158.0.8127.36/chrome",
      folder: "/engines/158.0.8127.36",
      stableDate: "2026-11-17",
      nextStableDate: "2026-12-08",
      installedAt: "2026-11-20T00:00:00.000Z",
      condition: "ok",
      problem: null,
    };
    const engineOn = async (day: string) =>
      byId(
        (
          await createMachineChecks({
            hostCompatibility: host(gpuHost),
            fontStoreDir: fontDir,
            deviceDb: deviceDb([row("fits", windowsConfig())]),
            profiles,
            latestEngine: () => latest,
            now: () => new Date(`${day}T09:00:00Z`),
          }).report()
        ).checks,
        "engine",
      );

    const behind = await engineOn("2026-12-23");
    expect(behind.pass).toBe(false);
    expect(behind.shortfalls).toEqual([
      {
        what: "Chrome 158 is behind stable since 2026-12-23: Chrome 159 was stable on 2026-12-08",
        devices: 1,
        instead: "Profiles on Latest still launch and claim an old Chrome major. Install a newer engine with tools/engine-install.sh latest.",
      },
    ]);
    expect(behind.explanation).toMatch(/The Latest engine \(Chrome 158\.0\.8127\.36\) is behind stable\./);
    expect(await engineOn("2026-12-21")).toMatchObject({ pass: true, shortfalls: [] });
  });

  it("serves the report at GET /api/machine-checks", async () => {
    const machineChecks = createMachineChecks({
      hostCompatibility: host(gpuHost),
      fontStoreDir: fontDir,
      deviceDb: deviceDb([row("fits", windowsConfig())]),
      profiles,
    });
    const app = buildHttpApi(new CoreApi({ machineChecks } as unknown as CoreContext));
    const response = await app.inject({ method: "GET", url: "/api/machine-checks" });
    await app.close();

    expect(response.statusCode).toBe(200);
    const body = response.json() as { checks: MachineCheck[]; completeDevices: number };
    expect(body.checks.map((check) => check.id)).toEqual(["engine", "webgl-limits", "webgl-extensions", "webgpu", "fonts", "device-data"]);
    expect(body.completeDevices).toBe(1);
  });
});
