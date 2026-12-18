import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CHROME_141_BRANDS, CHROME_141_FULL_VERSION_LIST, sampleDesktopConfig } from "@antidetect/fake-engine";
import { DEFAULT_DATA_DIR, loadReleases } from "@antidetect/device-catalog";
import { loadDeviceCatalog, randomDeviceId, withCatalog } from "../src/deviceCatalog.ts";
import { carriesProfiles, type DeviceDb } from "../src/deviceDb.ts";
import { listedPresets } from "../src/hardwarePresets.ts";
import { withTransferredDevices } from "../src/transferredDevices.ts";
import type { TransferredDevice } from "../src/transfer/transferredDeviceStore.ts";

const emptyDb: DeviceDb = { getConfig: () => null, getRow: () => null, listRows: () => [], close: () => {} };

// The 55 ids the core listed before the catalog package (spec D7: the device list does not change).
const MAIN_IDS = [
  "acer-nitro-5-an515-58-win10",
  "asus-rog-strix-g16-g614jv-win11",
  "asus-zenbook-14-oled-ux3402za-win11",
  "custom-desktop-12400f-rtx3060-win10",
  "custom-desktop-13400-rtx4060-ubuntu2404",
  "custom-desktop-5700x-rx6600-ubuntu2404",
  "custom-desktop-7600-rx7600-win11",
  "custom-desktop-7800x3d-rtx4070s-win11",
  "dell-inspiron-15-3520-win11",
  "dell-latitude-5440-win10",
  "dell-xps-15-9530-win11",
  "google-pixel-10-android16",
  "google-pixel-10-pro-android16",
  "google-pixel-10-pro-xl-android16",
  "google-pixel-6-android12",
  "google-pixel-7-android13",
  "google-pixel-7-pro-android13",
  "google-pixel-8-android14",
  "google-pixel-8-pro-android14",
  "google-pixel-9-android15",
  "google-pixel-9-pro-android15",
  "google-pixel-9-pro-xl-android15",
  "hp-elitebook-840-g9-win11",
  "hp-omen-16-wf0-win11",
  "hp-pavilion-15-eg0-win10",
  "imac-24-m1-2021-macos14",
  "imac-24-m3-2023-macos15",
  "lenovo-ideapad-slim-5-14abr8-win11",
  "lenovo-legion-5-16irx9-win11",
  "lenovo-thinkpad-t14-gen4-intel-win11",
  "lenovo-thinkpad-x1-carbon-gen11-ubuntu2404",
  "macbook-air-15-m3-2024-macos14",
  "macbook-air-m1-2020-macos12",
  "macbook-air-m2-2022-macos13",
  "macbook-pro-13-2020-intel-macos13",
  "macbook-pro-14-m1-pro-2021-macos14",
  "macbook-pro-14-m2-pro-2023-macos15",
  "macbook-pro-14-m3-2023-macos15",
  "macbook-pro-14-m4-2024-macos15",
  "mac-mini-m2-2023-macos15",
  "motorola-moto-g71-5g-android11",
  "oneplus-11r-android13",
  "oneplus-12r-android14",
  "oneplus-13r-android15",
  "samsung-galaxy-m32-android11",
  "samsung-galaxy-s21-android12",
  "samsung-galaxy-s22-android12",
  "samsung-galaxy-s22-plus-android12",
  "samsung-galaxy-s22-ultra-android12",
  "samsung-galaxy-s23-android13",
  "samsung-galaxy-s23-ultra-android13",
  "samsung-galaxy-s24-android14",
  "samsung-galaxy-s24-ultra-android14",
  "samsung-galaxy-s25-android15",
  "samsung-galaxy-s25-ultra-android15",
];

const SAMPLE_ID = "dell-xps-15-9530-win11";

describe("the shipped device catalog", () => {
  const catalog = loadDeviceCatalog();

  it("lists the same 55 devices as before the move, each with a source", () => {
    expect(catalog.length).toBe(55);
    expect(catalog.map((device) => device.id).sort()).toEqual([...MAIN_IDS].sort());
    for (const device of catalog) expect(device.source.length).toBeGreaterThan(0);
  });

  it("renders every device at the newest release-file major, Chrome 159", () => {
    const release = loadReleases().get(159)!;
    for (const device of catalog) {
      expect(device.deviceConfig.chromeVersion).toBe("159.0.8154.58");
      expect(device.deviceConfig.navigator.userAgentData.brands).toEqual(release.brands);
      expect(device.deviceConfig.navigator.userAgentData.fullVersionList).toEqual(release.fullVersionList);
    }
  });

  it("renders at a given major on request", () => {
    for (const device of loadDeviceCatalog(DEFAULT_DATA_DIR, 141)) {
      expect(device.deviceConfig.chromeVersion).toBe("141.0.7390.54");
      expect(device.deviceConfig.navigator.userAgentData.brands).toEqual(CHROME_141_BRANDS);
      expect(device.deviceConfig.navigator.userAgentData.fullVersionList).toEqual(CHROME_141_FULL_VERSION_LIST);
    }
  });

  it("joins the device list and feeds the random pick", () => {
    const devices = withCatalog(emptyDb, catalog);
    expect(devices.listRows().length).toBe(55);
    expect(devices.listRows({ os: "Android" }).every((row) => row.deviceClass === "android-phone")).toBe(true);
    const picked = randomDeviceId(devices);
    expect(catalog.some((device) => device.id === picked)).toBe(true);
    expect(devices.getRow(picked!)?.complete).toBe(true);
    expect(devices.getConfig(picked!)).not.toBeNull();
  });

  it("keeps the catalog complete flag on each row, and it agrees with the joined fields", () => {
    const devices = withCatalog(emptyDb, catalog);
    for (const device of catalog) {
      expect(devices.getRow(device.id)?.complete).toBe(device.complete);
      expect(carriesProfiles(device.deviceConfig)).toBe(device.complete);
    }
  });

  it("refuses to start when the package has no release for the engine major", () => {
    expect(() => loadDeviceCatalog(DEFAULT_DATA_DIR, 150)).toThrow(
      "no Chrome release 150 in the device catalog; available: 131, 141, 152",
    );
  });
});

describe("a catalog in a temporary data folder", () => {
  let dataDir: string | undefined;

  afterEach(async () => {
    if (dataDir) await rm(dataDir, { recursive: true, force: true });
    dataDir = undefined;
  });

  async function makeDataDir(devices: Record<string, unknown>): Promise<string> {
    dataDir = await mkdtemp(join(tmpdir(), "antidetect-catalog-"));
    await mkdir(join(dataDir, "devices"));
    await mkdir(join(dataDir, "releases"));
    await copyFile(join(DEFAULT_DATA_DIR, "releases", "chrome-141.json"), join(dataDir, "releases", "chrome-141.json"));
    for (const [name, value] of Object.entries(devices)) {
      await writeFile(join(dataDir, "devices", name), JSON.stringify(value));
    }
    return dataDir;
  }

  async function sampleDevice(): Promise<Record<string, unknown>> {
    return JSON.parse(await readFile(join(DEFAULT_DATA_DIR, "devices", `${SAMPLE_ID}.json`), "utf8"));
  }

  it("leaves a retired device out of the device list and the presets, and loads it by id", async () => {
    const active = await sampleDevice();
    const retired = { ...active, id: "retired-sample", retired: true };
    const catalog = loadDeviceCatalog(await makeDataDir({ [`${SAMPLE_ID}.json`]: active, "retired-sample.json": retired }));
    const devices = withCatalog(emptyDb, catalog);

    expect(devices.listRows().map((row) => row.id)).toEqual([SAMPLE_ID]);
    expect(listedPresets(catalog).map((preset) => preset.id)).toEqual([SAMPLE_ID]);
    // The folder holds no OS or GPU profile, so the device is incomplete and out of the pool.
    expect(devices.getRow(SAMPLE_ID)?.complete).toBe(false);
    expect(randomDeviceId(devices)).toBeNull();
    expect(devices.getRow("retired-sample")?.config.chromeVersion).toBe("141.0.7390.54");
    expect(devices.getConfig("retired-sample")).not.toBeNull();
  });

  it("stops with the file name when a device file is broken", async () => {
    const broken = { ...(await sampleDevice()), id: "broken", device: undefined };
    const brokenDir = await makeDataDir({ "broken.json": broken });
    expect(() => loadDeviceCatalog(brokenDir)).toThrow(/broken\.json/);
  });

  it("marks a database row complete only when its config carries the OS and GPU profile fields", () => {
    const complete = loadDeviceCatalog().find((device) => device.complete)!.deviceConfig;
    expect(carriesProfiles(complete)).toBe(true);
    expect(carriesProfiles(sampleDesktopConfig())).toBe(false);
    const { webgl2: _webgl2, ...noGpu } = complete;
    expect(carriesProfiles(noGpu)).toBe(false);
  });

  it("returns no id when the device list is empty", () => {
    expect(randomDeviceId(withCatalog(emptyDb, []))).toBeNull();
  });
});

describe("a device a restore carried", () => {
  const catalog = loadDeviceCatalog();
  const complete = catalog.find((device) => device.complete)!.deviceConfig;
  const carried: TransferredDevice = {
    id: "carried-device",
    label: "Carried device",
    os: "Windows",
    chromeVersion: complete.chromeVersion,
    row: null,
    config: complete,
    createdAt: "2026-11-23T00:00:00.000Z",
  };
  const devices = withTransferredDevices(withCatalog(emptyDb, catalog), {
    get: (id) => (id === carried.id ? carried : null),
  });

  it("resolves by id after the database and the catalog", () => {
    expect(devices.getConfig("carried-device")).toEqual(complete);
    expect(devices.getRow("carried-device")?.complete).toBe(true);
    expect(devices.getRow(SAMPLE_ID)?.id).toBe(SAMPLE_ID);
  });

  it("stays out of the device list and the random pool", () => {
    expect(devices.listRows().some((row) => row.id === "carried-device")).toBe(false);
    for (let draw = 0; draw < 200; draw += 1) expect(randomDeviceId(devices)).not.toBe("carried-device");
    const onlyCarried = withTransferredDevices(emptyDb, { get: () => carried });
    expect(randomDeviceId(onlyCarried)).toBeNull();
    expect(onlyCarried.getConfig("anything")).toEqual(complete);
  });
});
