import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { REFRESH_RATE_MAX_HZ, REFRESH_RATE_MIN_HZ, validateDeviceConfig, type DeviceConfig } from "../src/deviceConfig.ts";

function validConfig(): DeviceConfig {
  return {
    chromeVersion: "141.0.7390.54",
    navigator: {
      userAgent:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36",  // publish-audit: allow version string
      appVersion: "5.0 (Windows NT 10.0; Win64; x64)",
      platform: "Win32",
      vendor: "Google Inc.",
      hardwareConcurrency: 8,
      deviceMemory: 8,
      languages: ["en-US", "en"],
      maxTouchPoints: 0,
      userAgentData: {
        brands: [{ brand: "Chromium", version: "141" }],
        mobile: false,
        model: "",
        platform: "Windows",
        platformVersion: "15.0.0",
        fullVersionList: [{ brand: "Chromium", version: "141.0.7390.54" }],
        architecture: "x86",
        bitness: "64",
        wow64: false,
      },
    },
    screen: {
      width: 1920,
      height: 1080,
      availWidth: 1920,
      availHeight: 1040,
      colorDepth: 24,
      pixelDepth: 24,
      devicePixelRatio: 1,
      orientation: { type: "landscape-primary", angle: 0 },
    },
    webgl: {
      unmaskedVendor: "Google Inc. (NVIDIA)",
      unmaskedRenderer: "ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)",
      parameters: { MAX_TEXTURE_SIZE: 16384 },
      extensions: ["EXT_color_buffer_float", "OES_texture_float"],
    },
    noiseSeeds: { canvas: "a1", audio: "b2", webgl: "c3", rects: "d4" },
    fonts: ["Arial", "Segoe UI", "Times New Roman"],
    timezone: "America/New_York",
    locale: "en-US",
    firstDayOfWeek: 0,
    mediaDevices: [{ kind: "audioinput", label: "", groupId: "g1" }],
    networkInfo: { effectiveType: "4g", downlink: 10, rtt: 50, saveData: false },
    sensors: {
      available: false,
      sampleRateHz: 0,
      deviceMotion: false,
      deviceOrientation: false,
      accelerometer: false,
      gyroscope: false,
      magnetometer: false,
    },
    plugins: [{ name: "PDF Viewer", description: "Portable Document Format", filename: "internal-pdf-viewer" }],
    mimeTypes: [{ type: "application/pdf", description: "Portable Document Format", suffixes: "pdf" }],
    battery: { charging: true, level: 1, chargingTime: 0, dischargingTime: 0 },
    tls: { templateId: "chrome-141-win", ja3: "771,4865-4866", ja4: "t13d1516h2" },
  };
}

function hardwareFields() {
  return {
    webgl2: { parameters: { MAX_3D_TEXTURE_SIZE: 2048 }, extensions: ["EXT_color_buffer_float"] },
    webgpu: {
      info: { vendor: "apple", architecture: "metal-3", device: "", description: "" },
      features: ["shader-f16"],
      limits: { maxBindGroups: 4 } as Record<string, number>,
    },
    voices: [{ name: "Daniel", lang: "en-GB", localService: true, default: true, voiceURI: "Daniel" }],
    voiceTiming: { charsPerSecond: 16.2 },
    emojiFamily: "Apple Color Emoji",
    genericFonts: { sansSerif: "Helvetica", serif: "Times", monospace: "Menlo", systemUi: "System Font" },
    storage: { capacityGB: [512, 1000], volumeBytes: 499_999_997_952 },
    bluetooth: { adapterPresent: true },
  } satisfies Partial<DeviceConfig>;
}

describe("the JSON schema", () => {
  const schema = JSON.parse(readFileSync(join(import.meta.dirname, "..", "device-config.schema.json"), "utf8"));

  it("lists every hardware field as optional", () => {
    for (const field of Object.keys(hardwareFields())) {
      expect(schema.properties[field], field).toBeDefined();
      expect(schema.required).not.toContain(field);
    }
  });

  it("lists navigator.webdriver as an optional boolean", () => {
    expect(schema.properties.navigator.properties.webdriver.type).toBe("boolean");
    expect(schema.properties.navigator.required).not.toContain("webdriver");
  });

  it("holds the bounds of screen.refreshRate and an optional media block", () => {
    const { screen, media } = schema.properties;
    expect(screen.properties.refreshRate).toMatchObject({ type: "number", minimum: REFRESH_RATE_MIN_HZ, maximum: REFRESH_RATE_MAX_HZ });
    expect(screen.required).not.toContain("refreshRate");
    expect(media.properties.prefersReducedMotion.type).toBe("boolean");
    expect(schema.required).not.toContain("media");
  });

  it("requires every voice field of the contract", () => {
    expect(schema.properties.voices.items.required).toEqual(["name", "lang", "localService", "default", "voiceURI"]);
  });
});

describe("validateDeviceConfig", () => {
  it("accepts a coherent config", () => {
    const result = validateDeviceConfig(validConfig());
    expect(result.valid).toBe(true);
    expect(result.errors).toEqual([]);
  });

  it("rejects a non-object", () => {
    expect(validateDeviceConfig(null).valid).toBe(false);
    expect(validateDeviceConfig("x").valid).toBe(false);
    expect(validateDeviceConfig([]).valid).toBe(false);
  });

  it("reports a missing nested field by path", () => {
    const config = validConfig() as unknown as Record<string, unknown>;
    delete (config.navigator as Record<string, unknown>).userAgent;
    const result = validateDeviceConfig(config);
    expect(result.valid).toBe(false);
    expect(result.errors).toContain("missing field: navigator.userAgent");
  });

  it("reports a wrong field kind", () => {
    const config = validConfig() as unknown as Record<string, unknown>;
    (config as Record<string, unknown>).fonts = "Arial";
    const result = validateDeviceConfig(config);
    expect(result.valid).toBe(false);
    expect(result.errors).toContain("field fonts must be string[]");
  });

  it("rejects a non-finite number field", () => {
    const config = validConfig() as unknown as Record<string, unknown>;
    (config.navigator as Record<string, unknown>).hardwareConcurrency = Number.NaN;
    const result = validateDeviceConfig(config);
    expect(result.valid).toBe(false);
    expect(result.errors).toContain("field navigator.hardwareConcurrency must be number");
  });

  it("accepts the hardware profile fields", () => {
    const result = validateDeviceConfig({ ...validConfig(), ...hardwareFields() });
    expect(result.errors).toEqual([]);
  });

  it("checks each voice and each WebGPU limit", () => {
    const fields = hardwareFields();
    fields.voices.push({ name: "Old", lang: "en-US", default: false } as never);
    fields.webgpu.limits.maxBindGroups = "4" as never;
    const result = validateDeviceConfig({ ...validConfig(), ...fields });
    expect(result.errors).toEqual([
      "field voices[1].localService must be boolean",
      "field voices[1].voiceURI must be string",
      "field webgpu.limits.maxBindGroups must be number",
    ]);
  });

  it("refuses a hardware block with a missing or wrong field", () => {
    const fields = hardwareFields();
    const result = validateDeviceConfig({
      ...validConfig(),
      webgl2: { parameters: fields.webgl2.parameters },
      webgpu: { ...fields.webgpu, info: { vendor: "apple" } },
      voiceTiming: { charsPerSecond: "fast" },
      emojiFamily: 3,
      genericFonts: { sansSerif: "Arial" },
    });
    expect(result.errors).toEqual([
      "field webgl2.extensions must be string[]",
      "field webgpu.info.architecture must be string",
      "field webgpu.info.device must be string",
      "field webgpu.info.description must be string",
      "field voiceTiming.charsPerSecond must be number",
      "field emojiFamily must be string",
      "field genericFonts.serif must be string",
      "field genericFonts.monospace must be string",
      "field genericFonts.systemUi must be string",
    ]);
  });

  it("accepts a refresh rate from 1 to 500 and refuses another value (agent-display 2.5)", () => {
    const withRate = (refreshRate: unknown) =>
      validateDeviceConfig({ ...validConfig(), screen: { ...validConfig().screen, refreshRate } }).errors;
    for (const rate of [undefined, 1, 59.94, 60, 144, 500]) expect(withRate(rate), String(rate)).toEqual([]);
    for (const rate of [0, 0.5, 501, Number.NaN, "60", null]) {
      expect(withRate(rate), String(rate)).toEqual(["field screen.refreshRate must be a number from 1 to 500"]);
    }
  });

  it("accepts a media block with or without prefersReducedMotion and refuses a wrong type (agent-display 2.5)", () => {
    const withMedia = (media: unknown) => validateDeviceConfig({ ...validConfig(), media }).errors;
    for (const media of [undefined, {}, { prefersReducedMotion: true }, { prefersReducedMotion: false }]) {
      expect(withMedia(media)).toEqual([]);
    }
    expect(withMedia("reduce")).toEqual(["field media must be object"]);
    expect(withMedia({ prefersReducedMotion: "reduce" })).toEqual(["field media.prefersReducedMotion must be boolean"]);
  });

  it("accepts a config without the storage and bluetooth blocks (host-signal-consistency C5)", () => {
    const config = validConfig();
    expect("storage" in config || "bluetooth" in config).toBe(false);
    expect(validateDeviceConfig(config).errors).toEqual([]);
    expect(validateDeviceConfig({ ...config, storage: { capacityGB: [512] } }).errors).toEqual([]);
  });

  it("refuses a storage volume that is not a positive multiple of 4096", () => {
    const withVolume = (volumeBytes: unknown) =>
      validateDeviceConfig({ ...validConfig(), storage: { capacityGB: [512], volumeBytes } }).errors;
    const refused = ["field storage.volumeBytes must be a positive multiple of 4096"];
    expect(withVolume(1000)).toEqual(refused);
    expect(withVolume(0)).toEqual(refused);
    expect(withVolume(-4096)).toEqual(refused);
    expect(withVolume("4096")).toEqual(refused);
    expect(withVolume(4096.5)).toEqual(refused);
    expect(withVolume(4096)).toEqual([]);
  });

  it("refuses a storage or bluetooth block of the wrong type", () => {
    const result = validateDeviceConfig({
      ...validConfig(),
      storage: { capacityGB: [512, "1000"] },
      bluetooth: { adapterPresent: "yes" },
    });
    expect(result.errors).toEqual([
      "field bluetooth.adapterPresent must be boolean",
      "field storage.capacityGB must be a list of positive numbers",
    ]);
    expect(validateDeviceConfig({ ...validConfig(), storage: [512], bluetooth: true }).errors).toEqual([
      "field storage must be object",
      "field bluetooth.adapterPresent must be boolean",
    ]);
    expect(validateDeviceConfig({ ...validConfig(), storage: { capacityGB: [] } }).errors).toEqual([
      "field storage.capacityGB must be a list of positive numbers",
    ]);
  });

  it("accepts navigator.webdriver and checks it only when present (automation-port D5)", () => {
    const config = validConfig();
    expect(validateDeviceConfig({ ...config, navigator: { ...config.navigator, webdriver: false } }).errors).toEqual([]);
    const wrong = { ...config, navigator: { ...config.navigator, webdriver: "false" } };
    expect(validateDeviceConfig(wrong).errors).toEqual(["field navigator.webdriver must be boolean"]);
  });

  it("accepts an optional geolocation and checks its fields only when present", () => {
    expect(validateDeviceConfig({ ...validConfig(), geolocation: { latitude: 51.5, longitude: -0.12, accuracy: 20 } }).valid).toBe(true);
    const result = validateDeviceConfig({ ...validConfig(), geolocation: { latitude: "51.5", longitude: -0.12 } });
    expect(result.valid).toBe(false);
    expect(result.errors).toEqual([
      "field geolocation.latitude must be number",
      "field geolocation.accuracy must be number",
    ]);
  });
});
