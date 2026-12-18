// data/refresh-rates.json (agent-display spec 2.5, R14).

import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_DATA_DIR, REFRESH_RATE_FILE, loadDevices, loadProfiles, loadRefreshRates, loadReleases, render } from "../src/index.ts";
import { entryHash, lockedEntries } from "./lockedEntries.ts";

const SAMPLE_ID = "dell-xps-15-9530-win11";

describe("the shipped refresh rates", () => {
  const devices = loadDevices();
  const refreshRates = loadRefreshRates()!;

  it("hold one entry for each of the 55 devices, each with a source", () => {
    expect([...refreshRates.keys()].sort()).toEqual(devices.map((device) => device.id).sort());
    for (const entry of refreshRates.values()) expect(entry.source.length).toBeGreaterThan(0);
  });

  it("give 60 to every fallback entry and to a desktop with no fixed monitor", () => {
    for (const [id, entry] of refreshRates) {
      if (entry.basis === "fallback") expect(entry.refreshRate, id).toBe(60);
    }
    const noMonitor = devices.filter((device) => device.id.startsWith("custom-desktop-") || device.id.startsWith("mac-mini-"));
    expect(noMonitor.map((device) => refreshRates.get(device.id)!.basis)).toEqual(Array(6).fill("fallback"));
  });

  it("give each phone the rate of its run, or 60 when the run gave less than 60", () => {
    for (const device of devices.filter((item) => item.class === "mobile")) {
      const entry = refreshRates.get(device.id)!;
      expect(entry.source.startsWith(`research/refresh-rate/${device.id}.json: Chrome `), device.id).toBe(true);
      expect(["measured", "fallback"], device.id).toContain(entry.basis);
      expect(entry.refreshRate, device.id).toBeGreaterThanOrEqual(60);
    }
  });

  it("reach screen.refreshRate of every device through render", () => {
    const releases = loadReleases();
    const profiles = loadProfiles();
    for (const device of devices) {
      const config = render(device, 141, releases, profiles);
      expect(config.screen.refreshRate, device.id).toBe(refreshRates.get(device.id)!.refreshRate);
      expect(config.media, device.id).toBeUndefined();
    }
  });

  it("equal their locked hashes, one per entry", () => {
    const hashes = Object.fromEntries([...refreshRates].map(([id, entry]) => [`refresh-rates/${id}`, entryHash(entry)]));
    expect(hashes).toEqual(lockedEntries("refresh-rates"));
  });

  it("fail the lock when a shipped entry changes", () => {
    const entry = refreshRates.get(SAMPLE_ID)!;
    expect(entryHash({ ...entry, refreshRate: entry.refreshRate + 1 })).not.toBe(lockedEntries("refresh-rates")[`refresh-rates/${SAMPLE_ID}`]);
  });
});

describe("the refresh rate reader", () => {
  let dataDir: string;

  beforeEach(() => {
    dataDir = mkdtempSync(join(tmpdir(), "device-catalog-refresh-"));
    cpSync(DEFAULT_DATA_DIR, dataDir, { recursive: true });
  });

  afterEach(() => rmSync(dataDir, { recursive: true, force: true }));

  function rewrite(change: (entries: Record<string, unknown>) => void): void {
    const path = join(dataDir, REFRESH_RATE_FILE);
    const entries = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
    change(entries);
    writeFileSync(path, JSON.stringify(entries));
  }

  it("refuses a catalog with a device that has no entry", () => {
    rewrite((entries) => delete entries[SAMPLE_ID]);
    expect(() => loadDevices(dataDir)).toThrow(`refresh rate file refresh-rates.json is invalid: device ${SAMPLE_ID} has no entry`);
  });

  it("refuses an entry for an unknown id", () => {
    rewrite((entries) => (entries["dell-xps-99"] = entries[SAMPLE_ID]));
    expect(() => loadDevices(dataDir)).toThrow("refresh rate file refresh-rates.json is invalid: entry dell-xps-99 names no device");
  });

  it("refuses an entry of the wrong shape", () => {
    rewrite((entries) => (entries[SAMPLE_ID] = { refreshRate: 1000, basis: "guess" }));
    expect(() => loadDevices(dataDir)).toThrow(
      `refresh rate file refresh-rates.json is invalid: invalid field ${SAMPLE_ID}.refreshRate, expected a number from 1 to 500; ` +
        `invalid field ${SAMPLE_ID}.basis, expected spec, measured, fallback; invalid field ${SAMPLE_ID}.source`,
    );
  });

  it("renders without screen.refreshRate from a data folder without the file", () => {
    rmSync(join(dataDir, REFRESH_RATE_FILE));
    const device = loadDevices(dataDir).find((item) => item.id === SAMPLE_ID)!;
    const config = render(device, 141, loadReleases(dataDir), loadProfiles(dataDir));
    expect("refreshRate" in config.screen).toBe(false);
  });
});
