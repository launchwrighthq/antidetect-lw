// The disk and Bluetooth claim of a launch (host-signal-consistency spec 2.3, 2.6;
// checks C1, C2 and the first half of C4).

import { randomBytes } from "node:crypto";
import { mkdtemp, rm, statfs } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { defaultProfileOptions, validateDeviceConfig, type DeviceConfig } from "@antidetect/contracts";
import type { BrowserProfile } from "@antidetect/profiles";
import type { InstalledEngine } from "../src/engineStore.ts";
import { deviceCatalog } from "../src/hardwarePresets.ts";
import { boundDeviceConfig } from "../src/launchDevice.ts";
import { PLATFORM_HOST_SIGNALS, storageVolumeBytes, withHostSignals } from "../src/storageVolume.ts";

const TEST_ENGINE: InstalledEngine = {
  version: "141.0.7390.54",
  major: 141,
  target: "fake",
  source: "store",
  path: null,
  folder: null,
  stableDate: null,
  nextStableDate: null,
  installedAt: "2026-12-11T00:00:00.000Z",
  condition: "ok",
  problem: null,
};

const XPS = deviceCatalog.find((device) => device.id === "dell-xps-15-9530-win11")!.deviceConfig;
const WINDOWS = PLATFORM_HOST_SIGNALS.Windows!;

function withoutBlocks(config: DeviceConfig): DeviceConfig {
  const { storage: _storage, bluetooth: _bluetooth, ...rest } = structuredClone(config);
  return rest;
}

function catalogConfig(platform: string): DeviceConfig {
  return deviceCatalog.find((device) => device.platform === platform)!.deviceConfig;
}

describe("storageVolumeBytes", () => {
  // The values come from the five steps of spec 2.3, computed with Python hashlib.
  it.each([
    ["a1", 995_619_733_504],
    ["seed-two", 995_556_782_080],
  ])("gives the value of the spec steps for seed %s", (seed, bytes) => {
    expect(storageVolumeBytes(seed, [512, 1000], WINDOWS)).toBe(bytes);
  });

  it("gives one seed and one config the same value on every call", () => {
    const first = withHostSignals(XPS, "a1");
    for (let call = 0; call < 100; call += 1) expect(withHostSignals(XPS, "a1")).toEqual(first);
  });

  it.each(Object.entries(PLATFORM_HOST_SIGNALS))(
    "picks each capacity, stays in the %s band and gives multiples of 4096 over 10,000 seeds",
    (_platform, band) => {
      const capacityGB = [128, 256, 512, 1000];
      const picked = new Set<number>();
      for (let draw = 0; draw < 10_000; draw += 1) {
        const bytes = storageVolumeBytes(randomBytes(16).toString("hex"), capacityGB, band);
        expect(bytes % 4096).toBe(0);
        const capacity = capacityGB.find((size) => bytes > size * 1e9 * band.lo - 4096 && bytes <= size * 1e9 * band.hi);
        expect(capacity, `${bytes} is in no band`).toBeDefined();
        picked.add(capacity!);
      }
      expect([...picked].sort((a, b) => a - b)).toEqual(capacityGB);
    },
  );

  it("refuses an empty capacity list", () => {
    expect(() => storageVolumeBytes("a1", [], WINDOWS)).toThrow("storage.capacityGB lists no disk size");
  });
});

describe("withHostSignals", () => {
  it("keeps the capacity list and the adapter of a catalog config and adds a valid volume", () => {
    const config = withHostSignals(XPS, "a1");
    expect(config.storage!.capacityGB).toEqual(XPS.storage!.capacityGB);
    expect(config.bluetooth).toEqual(XPS.bluetooth);
    expect(config.storage!.volumeBytes).toBe(storageVolumeBytes("a1", XPS.storage!.capacityGB, WINDOWS));
    expect(validateDeviceConfig(config).errors).toEqual([]);
  });

  it.each([
    ["Windows", [512, 1000], true],
    ["macOS", [256, 512], true],
    ["Linux", [512, 1000], false],
    ["Android", [128, 256], true],
  ])("gives a %s config without blocks the platform table", (platform, capacityGB, adapterPresent) => {
    const config = withHostSignals(withoutBlocks(catalogConfig(platform)), "a1");
    expect(config.storage!.capacityGB).toEqual(capacityGB);
    expect(config.bluetooth).toEqual({ adapterPresent });
    expect(capacityGB.map((size) => Math.floor(config.storage!.volumeBytes! / 1e9) < size)).toContain(true);
  });

  it("leaves a claimed platform outside the table without blocks", () => {
    const config = withoutBlocks(XPS);
    config.navigator.userAgentData.platform = "Chrome OS";
    expect(withHostSignals(config, "a1")).toEqual(config);
  });

  it("changes the volume with the device, and keeps it for a copy with the same seed", () => {
    const pixel = catalogConfig("Android");
    expect(withHostSignals(pixel, "a1").storage!.volumeBytes).not.toBe(withHostSignals(XPS, "a1").storage!.volumeBytes);
    expect(withHostSignals(structuredClone(XPS), "a1").storage).toEqual(withHostSignals(XPS, "a1").storage);
  });
});

describe("boundDeviceConfig", () => {
  function profileAt(userDataDir: string): BrowserProfile {
    return {
      id: "p1",
      deviceProfileId: "dell-xps-15-9530-win11",
      seeds: { canvas: "c-seed", audio: "a-seed", webgl: "w-seed", rects: "r-seed" },
      userDataDir,
    } as BrowserProfile;
  }
  const deviceDb = { getConfig: (id: string) => deviceCatalog.find((device) => device.id === id)?.deviceConfig ?? null };

  it("gives one profile the same launch config in data folders on volumes of different sizes (C2)", async () => {
    const onDisk = await mkdtemp(join(tmpdir(), "antidetect-volume-"));
    const inMemory = await mkdtemp(join("/dev/shm", "antidetect-volume-"));
    try {
      const [disk, memory] = await Promise.all([statfs(onDisk), statfs(inMemory)]);
      expect(disk.blocks * disk.bsize).not.toBe(memory.blocks * memory.bsize);
      const first = boundDeviceConfig(profileAt(onDisk), defaultProfileOptions(), deviceDb, TEST_ENGINE);
      const second = boundDeviceConfig(profileAt(inMemory), defaultProfileOptions(), deviceDb, TEST_ENGINE);
      expect(second).toEqual(first);
      expect(first.storage!.volumeBytes).toBe(storageVolumeBytes("c-seed", XPS.storage!.capacityGB, WINDOWS));
      expect(first.bluetooth).toEqual({ adapterPresent: true });
    } finally {
      await rm(onDisk, { recursive: true, force: true });
      await rm(inMemory, { recursive: true, force: true });
    }
  });

  it("gives a devices.db config without blocks the platform table (C4)", () => {
    const row = { getConfig: () => withoutBlocks(XPS) };
    const config = boundDeviceConfig(profileAt("/unused"), defaultProfileOptions(), row, TEST_ENGINE);
    expect(config.storage).toEqual({ capacityGB: [512, 1000], volumeBytes: storageVolumeBytes("c-seed", [512, 1000], WINDOWS) });
    expect(config.bluetooth).toEqual({ adapterPresent: true });
  });
});
