// Device spread of bulk-actions spec 2.10 (D10) over the shipped catalog. A stub
// fitter decides which devices this host backs.

import { describe, expect, it } from "vitest";
import type { DeviceConfig } from "@antidetect/contracts";
import { checkCsvRows } from "../src/csvRows.ts";
import type { DeviceDb } from "../src/deviceDb.ts";
import { DeviceDealer, matchDevices, NoDeviceMatchError, parseDeviceRule, type DeviceDealDeps } from "../src/deviceDeal.ts";
import { withCatalog } from "../src/deviceCatalog.ts";
import { formFactorOf } from "../src/deviceReadModel.ts";
import { deviceCatalog } from "../src/hardwarePresets.ts";

const empty: DeviceDb = { getConfig: () => null, getRow: () => null, listRows: () => [], close: () => {} };
const devices = withCatalog(empty, deviceCatalog);
const windows = devices.listRows({ os: "Windows" }).filter((row) => row.complete);
const fittingIds = new Set(windows.slice(0, 8).map((row) => row.id));

// Eight Windows devices fit; every other device has one shortfall.
function deps(): DeviceDealDeps {
  const idOf = new Map<DeviceConfig, string>(devices.listRows().map((row) => [row.config, row.id]));
  return {
    deviceDb: devices,
    freshnessWindowDays: 365,
    fitter: (config) => ({ shortfalls: fittingIds.has(idOf.get(config)!) ? [] : ["WebGL MAX_TEXTURE_SIZE 16384 exceeds the host 8192"] }),
  };
}

function rule(text: string) {
  const parsed = parseDeviceRule(text);
  if (!parsed.ok) throw new Error(parsed.message);
  return parsed.rule;
}

describe("Device spread", () => {
  it("deals 20 picks from a filter of 8 fitting devices, each device 2 or 3 times", () => {
    expect(windows.length).toBeGreaterThan(8);
    const dealer = new DeviceDealer(deps(), true);
    const picks = Array.from({ length: 20 }, () => dealer.deal(rule("os=Windows")));
    const counts = new Map<string, number>();
    for (const pick of picks) counts.set(pick.deviceProfileId, (counts.get(pick.deviceProfileId) ?? 0) + 1);

    expect([...counts.keys()].sort()).toEqual([...fittingIds].sort());
    expect([...counts.values()].every((count) => count === 2 || count === 3)).toBe(true);
    expect(new Set(picks.slice(0, 8).map((pick) => pick.deviceProfileId)).size).toBe(8);
    expect(picks.every((pick) => pick.shortfalls.length === 0)).toBe(true);
  });

  it("deals shortfall devices with their lines only when no fitting device matches", () => {
    const dealer = new DeviceDealer(deps(), true);
    const picks = Array.from({ length: 5 }, () => dealer.deal(rule("os=macOS")));
    expect(picks.every((pick) => pick.shortfalls[0]?.includes("MAX_TEXTURE_SIZE"))).toBe(true);
  });

  it("gives device_shortfall warnings in the CSV check for a filter with only shortfall devices", () => {
    const rows = checkCsvRows(
      { columns: ["name", "device"], rows: [2, 3].map((line) => ({ line, values: { name: `Mac-${line}`, device: "os=macOS" }, extraCells: 0 })) },
      { existingNames: new Set(), groupNames: new Set(), devices: deps(), hasOrganisation: false, hasCookieImport: false },
    );
    expect(rows.map((row) => row.preview.warnings.map((warning) => warning.code))).toEqual([["device_shortfall"], ["device_shortfall"]]);
    expect(rows[0]!.preview.warnings[0]!.message).toContain("MAX_TEXTURE_SIZE");
    expect(rows[0]!.preview.errors).toEqual([]);
  });

  it("picks each device independently with spread off", () => {
    const dealer = new DeviceDealer({ ...deps(), randomBelow: () => 0 }, false);
    const picks = Array.from({ length: 4 }, () => dealer.deal(rule("os=Windows")).deviceProfileId);
    expect(new Set(picks).size).toBe(1);
  });

  it("keeps one pool per rule and draws every complete device for Random", () => {
    const dealer = new DeviceDealer(deps(), true);
    const random = Array.from({ length: 8 }, () => dealer.deal(rule("Random")).deviceProfileId);
    expect(random.every((id) => fittingIds.has(id))).toBe(true);
    expect(dealer.deal(rule(windows[9]!.id)).deviceProfileId).toBe(windows[9]!.id);
  });
});

describe("the rule Random with the setting newProfileDevice", () => {
  const formFactor = (id: string) => formFactorOf(devices.getRow(id)!.config);

  it("deals only desktop devices with random-desktop and only mobile devices with random-mobile", () => {
    const desktop = new DeviceDealer({ ...deps(), newProfileDevice: "random-desktop" }, true);
    expect(new Set(Array.from({ length: 30 }, () => formFactor(desktop.deal(rule("Random")).deviceProfileId)))).toEqual(new Set(["desktop"]));
    const mobile = new DeviceDealer({ ...deps(), newProfileDevice: "random-mobile" }, true);
    expect(new Set(Array.from({ length: 30 }, () => formFactor(mobile.deal(rule("Random")).deviceProfileId)))).toEqual(new Set(["mobile"]));
  });

  it("keeps a filter and an id of another form factor", () => {
    const dealer = new DeviceDealer({ ...deps(), newProfileDevice: "random-mobile" }, true);
    expect(fittingIds.has(dealer.deal(rule("os=Windows")).deviceProfileId)).toBe(true);
    expect(dealer.deal(rule(windows[9]!.id)).deviceProfileId).toBe(windows[9]!.id);
  });

  it("deals fitting desktop devices first", () => {
    const dealer = new DeviceDealer({ ...deps(), newProfileDevice: "random-desktop" }, true);
    expect(Array.from({ length: 8 }, () => dealer.deal(rule("Random")).deviceProfileId).every((id) => fittingIds.has(id))).toBe(true);
  });

  it("refuses an empty pool with the message that names the setting", () => {
    const desktopOnly = withCatalog(empty, deviceCatalog.filter((device) => !device.deviceConfig.navigator.userAgentData.mobile));
    const dealer = new DeviceDealer({ ...deps(), deviceDb: desktopOnly, newProfileDevice: "random-mobile" }, true);
    expect(() => dealer.deal(rule("Random"))).toThrow(NoDeviceMatchError);
    expect(() => dealer.deal(rule("Random"))).toThrow(/^no complete mobile device in the device list; set New profile device in Settings/);
  });
});

describe("device rules", () => {
  it("reads empty, Random, an id and a filter with every key", () => {
    expect(rule("")).toEqual({ kind: "random" });
    expect(rule("random")).toEqual({ kind: "random" });
    expect(rule("win-11-dell")).toEqual({ kind: "id", id: "win-11-dell" });
    expect(rule("os=Windows 11 class=windows-desktop chrome=141 freshness=fresh")).toEqual({
      kind: "filter",
      filter: { os: "Windows 11", deviceClass: "windows-desktop", chrome: "141", freshness: "fresh" },
    });
  });

  it("refuses an unknown key, a bad chrome major and a bad freshness", () => {
    expect(parseDeviceRule("color=red").ok).toBe(false);
    expect(parseDeviceRule("chrome=latest").ok).toBe(false);
    expect(parseDeviceRule("freshness=stale").ok).toBe(false);
    expect(parseDeviceRule("junk os=Windows").ok).toBe(false);
  });

  it("matches the chrome major and splits matches by host fit", () => {
    const major = windows[0]!.chromeVersion.split(".")[0]!;
    const match = matchDevices(deps(), rule(`os=windows chrome=${major}`));
    expect(match.fitting.length + match.shortfall.length).toBeGreaterThan(0);
    expect(matchDevices(deps(), rule("os=Windows chrome=1")).fitting).toEqual([]);
  });
});
