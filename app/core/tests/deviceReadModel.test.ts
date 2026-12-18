// The device read-model mapping (spec section 2.3). It derives the form factor
// and the short OS label from the config, and flags a row older than the
// freshness window as stale.

import { describe, expect, it } from "vitest";
import { sampleDesktopConfig, sampleMobileConfig } from "@antidetect/fake-engine";
import { deviceLabel, deviceLabelFromRow, deviceSummary, formFactorOf } from "../src/deviceReadModel.ts";
import type { DeviceRow } from "../src/deviceDb.ts";

function row(id: string, os: string, config = sampleDesktopConfig(), collectedAt = new Date().toISOString()): DeviceRow {
  return {
    id,
    deviceClass: "windows-laptop",
    os,
    chromeVersion: config.chromeVersion,
    validVersionMin: "141.0.0.0", // publish-audit: allow version string
    validVersionMax: "141.9999.0.0",
    source: "generator",
    collectedAt,
    needsVersionBump: false,
    complete: true,
    config,
  };
}

describe("device read model", () => {
  it("reads the form factor from the config", () => {
    expect(formFactorOf(sampleDesktopConfig())).toBe("desktop");
    expect(formFactorOf(sampleMobileConfig())).toBe("mobile");
  });

  it("builds a label with a short OS and the major Chrome version", () => {
    const label = deviceLabel(sampleDesktopConfig(), "Windows 11");
    expect(label.os).toBe("Windows 11");
    expect(label.osShort).toBe("Win 15");
    expect(label.chromeVersion).toBe("141");
    expect(label.formFactor).toBe("desktop");
  });

  it("shows the major of the launch engine in place of the row's own (engine-version-updates D14)", () => {
    const device = row("d1", "Windows 11");
    expect(deviceSummary(device, 90).chromeVersion).toBe("141");
    expect(deviceSummary(device, 90, new Date(), 152).chromeVersion).toBe("152");
    expect(deviceLabelFromRow(device, 152).chromeVersion).toBe("152");
    expect(deviceLabelFromRow(device).chromeVersion).toBe("141");
  });

  it("flags a row past the freshness window as stale", () => {
    const now = new Date("2026-11-18T00:00:00.000Z");
    const old = new Date("2026-01-01T00:00:00.000Z").toISOString();
    const fresh = new Date("2026-11-01T00:00:00.000Z").toISOString();
    expect(deviceSummary(row("d1", "Windows 11", sampleDesktopConfig(), old), 90, now).stale).toBe(true);
    expect(deviceSummary(row("d2", "Windows 11", sampleDesktopConfig(), fresh), 90, now).stale).toBe(false);
  });
});
