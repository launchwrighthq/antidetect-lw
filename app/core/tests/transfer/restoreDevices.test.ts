// The device record of a restore (profile-backup-transfer spec 2.7, D6). A device
// or preset the target lacks comes back from the archive into transferred_devices,
// and the launch uses it, never another device. A transferred device stays out of
// the device list and the random pool.

import { createReadStream } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import type { DeviceConfig } from "@antidetect/contracts";
import { randomDeviceId } from "../../src/deviceCatalog.ts";
import { deviceCatalog } from "../../src/hardwarePresets.ts";
import { BOUND_DEVICE, closeDataDirs, openDataDir, PASSPHRASE, seedProfile, writeArchive } from "./restoreFixtures.ts";

afterEach(closeDataDirs);

// The marker sits in a field the engine release leaves alone (engine-version-updates D14).
function markedConfig(marker: string): DeviceConfig {
  const config = structuredClone(deviceCatalog.find((device) => device.complete)!.deviceConfig);
  config.webgl.unmaskedRenderer = `${config.webgl.unmaskedRenderer} ${marker}`;
  return config;
}

describe("a device the target lacks", () => {
  it("stores the archived device, launches with it, and keeps it out of the list and the pool", async () => {
    const collected = markedConfig("collected-marker");
    const source = await openDataDir({ extraDevices: { "collected-device": collected } });
    const target = await openDataDir();
    const profile = await seedProfile(source, { deviceId: "collected-device" });

    const report = await target.restoreService().restore(createReadStream(await writeArchive(source, profile.id)), { passphrase: PASSPHRASE }, undefined, "file");

    expect(report.device).toMatchObject({ id: "collected-device", state: "carried" });
    expect(target.transferred.get("collected-device")?.config).toEqual(collected);
    await target.sessions.launch(profile.id);
    expect(target.launches[0]!.deviceConfig.webgl.unmaskedRenderer).toBe(collected.webgl.unmaskedRenderer);
    expect(target.deviceDb.listRows().some((row) => row.id === "collected-device")).toBe(false);
    for (let draw = 0; draw < 100; draw += 1) expect(randomDeviceId(target.deviceDb)).not.toBe("collected-device");
  });

  it("launches with the archived preset config, never the bound device", async () => {
    const preset = markedConfig("preset-marker");
    const source = await openDataDir({ extraDevices: { "custom-preset": preset } });
    const target = await openDataDir();
    const profile = await seedProfile(source, { options: { hardwarePresetId: "custom-preset" } });

    const report = await target.restoreService().restore(createReadStream(await writeArchive(source, profile.id)), { passphrase: PASSPHRASE }, undefined, "file");

    expect(report.preset).toMatchObject({ id: "custom-preset", state: "carried" });
    expect(report.device).toMatchObject({ id: BOUND_DEVICE, state: "present" });
    await target.sessions.launch(profile.id);
    const launched = target.launches[0]!.deviceConfig.webgl.unmaskedRenderer;
    expect(launched).toBe(preset.webgl.unmaskedRenderer);
    expect(launched).not.toBe(target.deviceDb.getConfig(BOUND_DEVICE)!.webgl.unmaskedRenderer);
  });

  it("fails a launch whose preset id resolves nowhere, naming the id", async () => {
    const dir = await openDataDir();
    const profile = await seedProfile(dir, { options: { hardwarePresetId: "preset-nowhere" } });
    await expect(dir.sessions.launch(profile.id)).rejects.toThrow(/preset-nowhere/);
    expect(dir.launches).toHaveLength(0);
  });

  it("uses the target's own copy of a device it holds", async () => {
    const source = await openDataDir();
    const target = await openDataDir();
    const profile = await seedProfile(source);
    const report = await target.restoreService().restore(createReadStream(await writeArchive(source, profile.id)), { passphrase: PASSPHRASE }, undefined, "file");
    expect(report.device).toMatchObject({ id: BOUND_DEVICE, state: "present", targetChromeVersion: null });
    expect(target.db.prepare("SELECT COUNT(*) AS count FROM transferred_devices").get()).toEqual({ count: 0 });
  });
});

// host-signal-consistency spec 2.6, D6, check C4.
describe("a target copy without the storage or bluetooth block", () => {
  function withBlocks(capacityGB: number[], adapterPresent: boolean): DeviceConfig {
    return { ...markedConfig("blocks"), storage: { capacityGB }, bluetooth: { adapterPresent } };
  }
  function withoutBlocks(config: DeviceConfig): DeviceConfig {
    const { storage: _storage, bluetooth: _bluetooth, ...rest } = structuredClone(config);
    return rest;
  }

  it("takes the archived blocks and launches with the values of the source", async () => {
    const archived = withBlocks([2000], false);
    const source = await openDataDir({ extraDevices: { "own-device": archived } });
    const target = await openDataDir({ extraDevices: { "own-device": withoutBlocks(archived) } });
    const profile = await seedProfile(source, { deviceId: "own-device" });
    const archive = await writeArchive(source, profile.id);

    await target.restoreService().restore(createReadStream(archive), { passphrase: PASSPHRASE }, undefined, "file");

    expect(target.transferred.get("own-device")?.config).toMatchObject({ storage: { capacityGB: [2000] }, bluetooth: { adapterPresent: false } });
    await source.sessions.launch(profile.id);
    await target.sessions.launch(profile.id);
    const [onSource, onTarget] = [source.launches[0]!.deviceConfig, target.launches[0]!.deviceConfig];
    expect(onTarget.storage).toEqual(onSource.storage);
    expect(onTarget.bluetooth).toEqual({ adapterPresent: false });
    expect(Math.floor(onTarget.storage!.volumeBytes! / 1e9)).toBeLessThan(2000);
  });

  it("adds the block to a transferred row of an older restore and keeps its other fields", async () => {
    const archived = withBlocks([4000], true);
    const source = await openDataDir({ extraDevices: { "carried-device": archived } });
    const target = await openDataDir();
    const older = withoutBlocks(markedConfig("older-copy"));
    target.transferred.insert({ id: "carried-device", label: "Older copy", os: "Windows", chromeVersion: "141.0.7390.54", row: null, config: older, createdAt: "2026-11-01T00:00:00.000Z" });
    const profile = await seedProfile(source, { deviceId: "carried-device" });

    await target.restoreService().restore(createReadStream(await writeArchive(source, profile.id)), { passphrase: PASSPHRASE }, undefined, "file");

    const kept = target.transferred.get("carried-device")!.config;
    expect(kept.webgl.unmaskedRenderer).toBe(older.webgl.unmaskedRenderer);
    expect(kept).toMatchObject({ storage: { capacityGB: [4000] }, bluetooth: { adapterPresent: true } });
  });
});
