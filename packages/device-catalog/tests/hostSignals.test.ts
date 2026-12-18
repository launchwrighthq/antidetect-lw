// data/host-signals.json (host-signal-consistency spec 2.4, D3, D5, check C3).

import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_DATA_DIR, HOST_SIGNAL_FILE, loadDevices, loadHostSignals, loadProfiles, loadReleases, render } from "../src/index.ts";
import { entryHash, lockedEntries } from "./lockedEntries.ts";

const SAMPLE_ID = "dell-xps-15-9530-win11";

describe("the shipped host signals", () => {
  const devices = loadDevices();
  const hostSignals = loadHostSignals()!;

  it("hold one entry for each of the 55 devices", () => {
    expect([...hostSignals.keys()].sort()).toEqual(devices.map((device) => device.id).sort());
    expect(hostSignals.size).toBe(55);
  });

  it("claim an adapter for every device but a custom desktop (D5)", () => {
    for (const device of devices) {
      const customDesktop = device.id.startsWith("custom-desktop-");
      expect(hostSignals.get(device.id)!.bluetooth, device.id).toBe(!customDesktop);
    }
    expect(devices.filter((device) => device.id.startsWith("custom-desktop-")).map((device) => device.platform).sort()).toEqual([
      "Linux",
      "Linux",
      "Windows",
      "Windows",
      "Windows",
    ]);
  });

  it("reach the config of every device through render", () => {
    const releases = loadReleases();
    const profiles = loadProfiles();
    for (const device of devices) {
      const entry = hostSignals.get(device.id)!;
      const config = render(device, 141, releases, profiles);
      expect(config.storage, device.id).toEqual({ capacityGB: entry.capacityGB });
      expect(config.bluetooth, device.id).toEqual({ adapterPresent: entry.bluetooth });
    }
  });

  it("equal their locked hashes, one per entry", () => {
    const hashes = Object.fromEntries([...hostSignals].map(([id, entry]) => [`host-signals/${id}`, entryHash(entry)]));
    expect(hashes).toEqual(lockedEntries("host-signals"));
  });

  it("fail the lock when a shipped entry changes", () => {
    const entry = hostSignals.get(SAMPLE_ID)!;
    const locked = lockedEntries("host-signals")[`host-signals/${SAMPLE_ID}`];
    expect(entryHash({ ...entry, capacityGB: [...entry.capacityGB, 2000] })).not.toBe(locked);
    expect(entryHash({ ...entry, bluetooth: !entry.bluetooth })).not.toBe(locked);
  });
});

describe("the host signal reader", () => {
  let dataDir: string;

  beforeEach(() => {
    dataDir = mkdtempSync(join(tmpdir(), "device-catalog-signals-"));
    cpSync(DEFAULT_DATA_DIR, dataDir, { recursive: true });
  });

  afterEach(() => rmSync(dataDir, { recursive: true, force: true }));

  function rewrite(change: (entries: Record<string, unknown>) => void): void {
    const path = join(dataDir, HOST_SIGNAL_FILE);
    const entries = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
    change(entries);
    writeFileSync(path, JSON.stringify(entries));
  }

  it("refuses a catalog with a device that has no entry", () => {
    rewrite((entries) => delete entries[SAMPLE_ID]);
    expect(() => loadDevices(dataDir)).toThrow(`host signal file host-signals.json is invalid: device ${SAMPLE_ID} has no entry`);
  });

  it("refuses an entry for an unknown id", () => {
    rewrite((entries) => (entries["dell-xps-99"] = entries[SAMPLE_ID]));
    expect(() => loadDevices(dataDir)).toThrow("host signal file host-signals.json is invalid: entry dell-xps-99 names no device");
  });

  it("refuses an entry of the wrong shape", () => {
    rewrite((entries) => (entries[SAMPLE_ID] = { capacityGB: [], bluetooth: "yes" }));
    expect(() => loadDevices(dataDir)).toThrow(
      `host signal file host-signals.json is invalid: invalid field ${SAMPLE_ID}.capacityGB, expected a list of positive whole numbers; ` +
        `invalid field ${SAMPLE_ID}.bluetooth; invalid field ${SAMPLE_ID}.source`,
    );
  });

  it("renders without the blocks from a data folder without the file", () => {
    rmSync(join(dataDir, HOST_SIGNAL_FILE));
    const device = loadDevices(dataDir).find((item) => item.id === SAMPLE_ID)!;
    const config = render(device, 141, loadReleases(dataDir), loadProfiles(dataDir));
    expect("storage" in config || "bluetooth" in config).toBe(false);
  });
});
