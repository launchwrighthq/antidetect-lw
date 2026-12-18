import { describe, expect, it } from "vitest";
import { validateDeviceConfig, type DeviceConfig } from "@antidetect/contracts";
import { sampleDesktopConfig } from "@antidetect/fake-engine";
import { loadProfiles } from "@antidetect/device-catalog";
import { loadDeviceCatalog } from "../src/deviceCatalog.ts";
import { carriesProfiles, type DeviceDb, type DeviceRow } from "../src/deviceDb.ts";
import { withProfileJoin } from "../src/deviceRowProfiles.ts";

const profiles = loadProfiles();
const M2_RENDERER = "ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)";
const GENERATED_EXTENSIONS = ["EXT_color_buffer_float", "OES_texture_float", "WEBGL_debug_renderer_info"];

// The shape of a generated database row: no OS or GPU profile field, and three WebGL1 values.
function generatedConfig(platform: string, platformVersion: string, unmaskedRenderer: string, model = ""): DeviceConfig {
  const base = sampleDesktopConfig();
  return {
    ...base,
    navigator: {
      ...base.navigator,
      userAgentData: { ...base.navigator.userAgentData, platform, platformVersion, model },
    },
    webgl: {
      unmaskedVendor: "Google Inc. (Apple)",
      unmaskedRenderer,
      parameters: { MAX_TEXTURE_SIZE: 16384 },
      extensions: GENERATED_EXTENSIONS,
    },
  };
}

function rowOf(id: string, source: DeviceRow["source"], config: DeviceConfig): DeviceRow {
  return {
    id,
    deviceClass: "mac-laptop",
    os: "macOS",
    chromeVersion: config.chromeVersion,
    validVersionMin: config.chromeVersion,
    validVersionMax: config.chromeVersion,
    source,
    collectedAt: "2026-11-18T21:20:21.474400+00:00",
    needsVersionBump: false,
    complete: carriesProfiles(config),
    config,
  };
}

function dbOf(rows: DeviceRow[]): DeviceDb {
  const find = (id: string) => rows.find((row) => row.id === id) ?? null;
  return { getConfig: (id) => find(id)?.config ?? null, getRow: find, listRows: () => rows, close: () => {} };
}

describe("the profile join of a device database row", () => {
  const m2 = generatedConfig("macOS", "14.6.1", M2_RENDERER);
  const m2Profile = profiles.gpu.get("angle-apple-angle-metal-renderer-apple-m2-unspecified-version")!;
  const devices = withProfileJoin(
    dbOf([
      rowOf("generated-m2", "generator", m2),
      rowOf("imported-m2", "import", m2),
      rowOf("generated-unknown-gpu", "generator", generatedConfig("macOS", "14.6.1", "ANGLE (Nobody, No GPU, OpenGL 4.6)")),
      rowOf("generated-unknown-os", "generator", generatedConfig("macOS", "11.0.0", M2_RENDERER)),
    ]),
    profiles,
  );

  it("completes a generated row whose OS key and gpu key both have a profile", () => {
    const row = devices.getRow("generated-m2")!;
    expect(row.complete).toBe(true);
    expect(row.config.voices).toEqual(profiles.os.get("macos-14")!.voices);
    expect(row.config.emojiFamily).toBe("Apple Color Emoji");
    expect(row.config.webgl2).toEqual(m2Profile.webgl2);
    expect(row.config.webgpu).toEqual(m2Profile.webgpu);
    expect(validateDeviceConfig(row.config).errors).toEqual([]);
    expect(devices.getConfig("generated-m2")).toEqual(row.config);
    expect(devices.listRows().find((listed) => listed.id === "generated-m2")).toEqual(row);
  });

  it("gives a generated row the measured WebGL1 values and keeps its renderer strings", () => {
    const { webgl } = devices.getRow("generated-m2")!.config;
    expect(webgl).toEqual({ unmaskedVendor: "Google Inc. (Apple)", unmaskedRenderer: M2_RENDERER, ...m2Profile.webgl });
  });

  it("keeps the WebGL1 values of a row that a collector or an import wrote", () => {
    const row = devices.getRow("imported-m2")!;
    expect(row.complete).toBe(true);
    expect(row.config.webgl.extensions).toEqual(GENERATED_EXTENSIONS);
    expect(row.config.webgl.parameters).toEqual({ ...m2Profile.webgl.parameters, MAX_TEXTURE_SIZE: 16384 });
  });

  it("leaves a row without a GPU profile or an OS profile as it is, and not complete", () => {
    for (const id of ["generated-unknown-gpu", "generated-unknown-os"]) {
      const row = devices.getRow(id)!;
      expect(row.complete).toBe(false);
      expect(row.config.webgl.extensions).toEqual(GENERATED_EXTENSIONS);
      expect(row.config.voices).toBeUndefined();
    }
  });

  it("leaves a row that already carries the profile fields unchanged", () => {
    const carried = loadDeviceCatalog().find((device) => device.complete && device.platform === "Windows")!.deviceConfig;
    const row = withProfileJoin(dbOf([rowOf("collected", "collector", carried)]), profiles).getRow("collected")!;
    expect(row.config).toBe(carried);
    expect(row.complete).toBe(true);
  });

  it("leaves the generated Mali-G720 MC12 row not complete: no browser reports that renderer", () => {
    const config = generatedConfig("Android", "15.0.0", "ANGLE (ARM, Mali-G720 MC12, OpenGL ES 3.2)", "SM-S921B");
    const row = withProfileJoin(dbOf([rowOf("generated-mali", "generator", config)]), profiles).getRow("generated-mali")!;
    expect(row.complete).toBe(false);
    expect(row.config).toBe(config);
  });
});
