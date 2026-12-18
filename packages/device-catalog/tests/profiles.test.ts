import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  DEFAULT_DATA_DIR,
  gpuKey,
  gpuProfileFor,
  joinProfiles,
  loadDevices,
  loadProfiles,
  loadReleases,
  osKeyFor,
  profilesFor,
  render,
} from "../src/index.ts";

const M4_KEY = "angle-apple-angle-metal-renderer-apple-m4-unspecified-version";
const M1_KEY = "angle-apple-angle-metal-renderer-apple-m1-unspecified-version";
const M4_ID = "macbook-pro-14-m4-2024-macos15";
const ANDROID_OS_KEYS = [
  "android-11",
  "android-11-samsung",
  "android-12",
  "android-12-samsung",
  "android-13",
  "android-13-oneplus",
  "android-13-samsung",
  "android-14",
  "android-14-oneplus",
  "android-14-samsung",
  "android-15",
  "android-15-oneplus",
  "android-15-samsung",
  "android-16",
];

describe("the profiles", () => {
  const profiles = loadProfiles();
  const devices = loadDevices();
  const byId = (id: string) => devices.find((device) => device.id === id)!;

  it("hold 21 OS keys and 28 GPU profiles, the Apple M1 and M4 ones measured on their own GPU", () => {
    expect([...profiles.os.keys()].sort()).toEqual(
      [...ANDROID_OS_KEYS, "macos-12", "macos-13", "macos-14", "macos-15", "ubuntu-24.04", "windows-10", "windows-11"].sort(),
    );
    expect(profiles.gpu.size).toBe(28);
    const measured = [...profiles.gpu].filter(([, profile]) => !profile.source.inferred).map(([key]) => key);
    expect(measured).toEqual([M1_KEY, M4_KEY]);
  });

  it("give every device an OS key", () => {
    expect(devices.filter((device) => profilesFor(device, profiles).osKey === null)).toEqual([]);
  });

  it.each([
    ["samsung-galaxy-m32-android11", "android-11-samsung"],
    ["motorola-moto-g71-5g-android11", "android-11"],
    ["oneplus-11r-android13", "android-13-oneplus"],
    ["oneplus-12r-android14", "android-14-oneplus"],
    ["samsung-galaxy-s25-android15", "android-15-samsung"],
    ["google-pixel-9-android15", "android-15"],
  ])("key the Android vendor of %s as %s", (id, osKey) => {
    expect(osKeyFor(byId(id), profiles.osKeys)).toBe(osKey);
  });

  it("key a GPU by the slug of its renderer", () => {
    expect(gpuKey("ANGLE (Apple, ANGLE Metal Renderer: Apple M4, Unspecified Version)")).toBe(M4_KEY);
    expect(gpuKey("ANGLE (Samsung Xclipse 920) on Vulkan 1.1.179")).toBe("angle-samsung-xclipse-920-on-vulkan-1-1-179");
    expect(gpuKey("ANGLE (Intel, Mesa Intel(R) Graphics (RPL-P), OpenGL 4.6)")).toBe("angle-intel-mesa-intel-r-graphics-rpl-p-opengl-4-6");
  });

  it.each([
    ["Mali-G78", "ANGLE (ARM, Mali-G78, OpenGL ES 3.2)"],
    ["Adreno (TM) 740", "ANGLE (Qualcomm, Adreno (TM) 740, OpenGL ES 3.2)"],
    [
      "ANGLE (Samsung Xclipse 920) on Vulkan 1.1.179",
      "ANGLE (Samsung Electronics Co. Ltd., ANGLE (Samsung Xclipse 920) on Vulkan 1.1.179, OpenGL ES 3.2)",
    ],
  ])("join the bare renderer %s and its ANGLE form", (bare, wrapped) => {
    expect(gpuKey(wrapped)).toBe(gpuKey(bare));
    expect(profiles.gpu.has(gpuKey(bare))).toBe(true);
  });

  it("apply an OS override of a GPU profile to its OS key only", () => {
    const macos12 = profilesFor(byId("macbook-air-m1-2020-macos12"), profiles).gpu!;
    const macos14 = profilesFor(byId("imac-24-m1-2021-macos14"), profiles).gpu!;
    expect(macos12.webgpu?.info.architecture).toBe("common-3");
    expect(macos14.webgpu?.info.architecture).toBe("metal-3");
    expect(macos12.webgpu?.limits).toEqual(macos14.webgpu?.limits);
    expect(macos12.osOverrides).toBeUndefined();
    expect(profiles.gpu.get(M1_KEY)!.webgpu?.info.architecture).toBe("metal-3");
    expect(gpuProfileFor(profiles.gpu.get(M1_KEY)!, "macos-12").source.inferred).toBe(true);
  });

  it("keep the top-level WebGPU when an override has none", () => {
    const s21 = profilesFor(byId("samsung-galaxy-s21-android12"), profiles).gpu!;
    const pixel = profilesFor(byId("google-pixel-6-android12"), profiles).gpu!;
    expect(s21.source.chromeVersion).toMatch(/^114\./);
    expect(s21.webgl2.parameters.MAX_VERTEX_ATTRIBS).toBe(32);
    expect(pixel.webgl2.parameters.MAX_VERTEX_ATTRIBS).toBe(16);
    expect(s21.webgpu).toEqual(pixel.webgpu);
  });

  it("give Android two speak events and desktops three", () => {
    for (const key of ANDROID_OS_KEYS) expect(profiles.os.get(key)!.speakEvents).toEqual(["start", "end"]);
    expect(profiles.os.get("windows-11")!.speakEvents).toEqual(["start", "boundary", "end"]);
  });

  it("render the GPU and OS fields of a complete device, with the device WebGL1 values first", () => {
    const device = byId(M4_ID);
    const config = render(device, 152);
    expect(config.webgpu?.info.vendor).toBe("apple");
    expect(config.webgl2?.extensions).toContain("EXT_color_buffer_float");
    expect(config.voices?.length).toBe(209);
    expect(config.voices?.[0]?.name).toBe("Samantha");
    expect(config.webgl.extensions).toEqual(device.device.webgl.extensions);
    expect(config.webgl.parameters.DEPTH_BITS).toBe(24);
    expect(config.webgl.parameters.UNMASKED_RENDERER_WEBGL).toBeUndefined();
  });

  it("append the macOS version marker families after the device families", () => {
    const device = byId("macbook-air-m1-2020-macos12");
    const extra = profiles.os.get("macos-12")!.extraFonts!.map((entry) => entry.family);
    expect(extra).toEqual(["Noto Sans Gunjala Gondi", "Noto Sans Masaram Gondi", "Noto Serif Yezidi"]);
    expect(render(device, 141).fonts).toEqual([...device.device.fonts, ...extra]);
    expect(profiles.os.get("macos-15")!.extraFonts!.map((entry) => entry.family)).toContain("Noto Sans Canadian Aboriginal");
    expect(profiles.os.get("windows-11")!.extraFonts).toBeUndefined();
  });

  it("add an extra family that the device already lists only once", () => {
    const device = byId("macbook-air-m1-2020-macos12");
    const os = new Map(profiles.os);
    const extraFonts = [
      { family: "Noto Serif Yezidi", source: "test" },
      { family: "Helvetica", source: "test" },
    ];
    os.set("macos-12", { ...profiles.os.get("macos-12")!, extraFonts });
    const fonts = render(device, 141, loadReleases(), { ...profiles, os }).fonts;
    expect(fonts).toEqual([...device.device.fonts, "Noto Serif Yezidi"]);
  });
});

describe("the join of a config with no device file", () => {
  const profiles = loadProfiles();
  const rendered = render(loadDevices().find((device) => device.id === M4_ID)!, 141, loadReleases(), {
    osKeys: [],
    os: new Map(),
    gpu: new Map(),
    hostSignals: profiles.hostSignals,
    refreshRates: profiles.refreshRates,
  });
  const found = profilesFor({ platform: rendered.navigator.userAgentData.platform, device: rendered }, profiles);

  it("finds the profiles by the platform, the platform version and the renderer of the config", () => {
    expect(found.osKey).toBe("macos-15");
    expect(found.gpuKey).toBe(M4_KEY);
  });

  it("gives the config of render when the own WebGL1 values win", () => {
    const device = loadDevices().find((entry) => entry.id === M4_ID)!;
    expect(joinProfiles(rendered, found)).toEqual(render(device, 141));
  });

  it("replaces the WebGL1 values and keeps the renderer strings when the profile wins", () => {
    const { webgl } = joinProfiles(rendered, found, "profile");
    const { unmaskedVendor, unmaskedRenderer } = rendered.webgl;
    expect(webgl).toEqual({ unmaskedVendor, unmaskedRenderer, ...found.gpu!.webgl });
  });
});

describe("the profile reader refuses a broken file", () => {
  let dataDir: string;

  beforeEach(() => {
    dataDir = mkdtempSync(join(tmpdir(), "device-catalog-"));
    cpSync(DEFAULT_DATA_DIR, dataDir, { recursive: true });
  });

  afterEach(() => rmSync(dataDir, { recursive: true, force: true }));

  function edit(relative: string, change: (value: Record<string, any>) => void): void {
    const path = join(dataDir, relative);
    const value = JSON.parse(readFileSync(path, "utf8"));
    change(value);
    writeFileSync(path, JSON.stringify(value));
  }

  it.each([
    ["os/windows-11.json", (v: Record<string, any>) => (v.osKey = "windows-12"), "OS profile file windows-11.json is invalid: osKey windows-12 differs from the file name"],
    ["os/windows-11.json", (v: Record<string, any>) => delete v.voices[0].voiceURI, "invalid field voices[0].voiceURI"],
    ["os/windows-11.json", (v: Record<string, any>) => delete v.sources.voices, "sources.voices must be an object"],
    [`gpu/${M4_KEY}.json`, (v: Record<string, any>) => (v.unmaskedRenderer = "Apple M5"), "differs from the gpu key of the renderer, apple-m5"],
    [`gpu/${M4_KEY}.json`, (v: Record<string, any>) => (v.webgpu.limits.x = "1"), "invalid field webgpu.limits.x"],
    ["os-keys.json", (v: Record<string, any>) => (v.rules[0].platform = "ChromeOS"), "unknown platform ChromeOS in rules[0]"],
    ["os-keys.json", (v: Record<string, any>) => (v.rules[7].modelPrefix = ""), "invalid field rules[7].modelPrefix"],
    ["os/android-12.json", (v: Record<string, any>) => (v.speakEvents = ["pause"]), "invalid field profile.speakEvents"],
    ["os/windows-11.json", (v: Record<string, any>) => (v.extraFonts = "Aldhabi"), "invalid field profile.extraFonts"],
    ["os/macos-12.json", (v: Record<string, any>) => (v.extraFonts[0].source = ""), "invalid field extraFonts[0].source"],
    ["os/macos-12.json", (v: Record<string, any>) => v.extraFonts.push(v.extraFonts[0]), "profile.extraFonts names a family twice"],
    [`gpu/${M1_KEY}.json`, (v: Record<string, any>) => (v.osOverrides["macos-12"].webgl3 = {}), "unknown field osOverrides.macos-12.webgl3"],
    [`gpu/${M1_KEY}.json`, (v: Record<string, any>) => delete v.osOverrides["macos-12"].source, "osOverrides.macos-12.source must be an object"],
  ])("%s", (relative, change, message) => {
    edit(relative, change);
    expect(() => loadProfiles(dataDir)).toThrow(message);
  });
});
