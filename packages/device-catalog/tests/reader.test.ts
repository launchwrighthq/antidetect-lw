import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_DATA_DIR, loadDevices, loadReleases } from "../src/index.ts";

const SAMPLE_ID = "dell-xps-15-9530-win11";

function sampleDevice(): Record<string, unknown> & { device: Record<string, unknown> } {
  return JSON.parse(readFileSync(join(DEFAULT_DATA_DIR, "devices", `${SAMPLE_ID}.json`), "utf8"));
}

describe("the device reader refuses a broken file", () => {
  let dataDir: string;

  beforeEach(() => {
    dataDir = mkdtempSync(join(tmpdir(), "device-catalog-"));
    for (const folder of ["devices", "os", "gpu"]) mkdirSync(join(dataDir, folder));
    copyFileSync(join(DEFAULT_DATA_DIR, "os-keys.json"), join(dataDir, "os-keys.json"));
  });

  afterEach(() => rmSync(dataDir, { recursive: true, force: true }));

  function writeDevice(name: string, value: unknown): void {
    writeFileSync(join(dataDir, "devices", name), JSON.stringify(value));
  }

  it("accepts an unchanged copy, incomplete without its profiles", () => {
    writeDevice(`${SAMPLE_ID}.json`, sampleDevice());
    expect(loadDevices(dataDir).map(({ id, complete }) => ({ id, complete }))).toEqual([{ id: SAMPLE_ID, complete: false }]);
  });

  it("with a release field", () => {
    const device = sampleDevice();
    device.device.chromeVersion = "141.0.7390.54";
    writeDevice(`${SAMPLE_ID}.json`, device);
    expect(() => loadDevices(dataDir)).toThrow(`device file ${SAMPLE_ID}.json is invalid: holds the release field device.chromeVersion`);
  });

  it("with a missing required field", () => {
    const { label: _label, ...device } = sampleDevice();
    writeDevice(`${SAMPLE_ID}.json`, device);
    expect(() => loadDevices(dataDir)).toThrow(`device file ${SAMPLE_ID}.json is invalid: missing field label`);
  });

  it("with an unknown platform", () => {
    writeDevice(`${SAMPLE_ID}.json`, { ...sampleDevice(), platform: "ChromeOS" });
    expect(() => loadDevices(dataDir)).toThrow(`device file ${SAMPLE_ID}.json is invalid: unknown platform ChromeOS`);
  });

  it("with a file name that differs from the id", () => {
    writeDevice("renamed.json", sampleDevice());
    expect(() => loadDevices(dataDir)).toThrow(`device file renamed.json is invalid: file name differs from the id ${SAMPLE_ID}`);
  });

  it("with broken JSON", () => {
    writeFileSync(join(dataDir, "devices", "broken.json"), "{");
    expect(() => loadDevices(dataDir)).toThrow(/device file broken\.json cannot be read/);
  });
});

describe("the release reader", () => {
  let dataDir: string;

  afterEach(() => rmSync(dataDir, { recursive: true, force: true }));

  it("refuses a release without a valid stable date", () => {
    dataDir = mkdtempSync(join(tmpdir(), "device-catalog-"));
    mkdirSync(join(dataDir, "releases"));
    const release = JSON.parse(readFileSync(join(DEFAULT_DATA_DIR, "releases", "chrome-141.json"), "utf8")) as Record<string, unknown>;
    for (const value of [undefined, "2025-02-30", "30 Sep 2025"]) {
      writeFileSync(join(dataDir, "releases", "chrome-141.json"), JSON.stringify({ ...release, stableDate: value }));
      expect(() => loadReleases(dataDir)).toThrow("release file chrome-141.json is invalid: field stableDate must be a date YYYY-MM-DD");
    }
  });

  it("refuses a release whose major differs from its file name", () => {
    dataDir = mkdtempSync(join(tmpdir(), "device-catalog-"));
    mkdirSync(join(dataDir, "releases"));
    const release = readFileSync(join(DEFAULT_DATA_DIR, "releases", "chrome-141.json"), "utf8");
    writeFileSync(join(dataDir, "releases", "chrome-142.json"), release);
    expect(() => loadReleases(dataDir)).toThrow(/release file chrome-142\.json is invalid: field major must be 142/);
  });
});
