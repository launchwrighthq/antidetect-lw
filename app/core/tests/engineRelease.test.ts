// The release fields of a launch follow the engine (engine-version-updates D14,
// 2.10): the release file of the engine major, with the engine's own full version.

import { describe, expect, it } from "vitest";
import { loadReleases } from "@antidetect/device-catalog";
import { sampleDesktopConfig, sampleMobileConfig } from "@antidetect/fake-engine";
import { applyEngineRelease, releaseMajors, type InstalledEngine } from "../src/index.ts";

function engine(version: string): InstalledEngine {
  return {
    version,
    major: Number(version.split(".")[0]),
    target: "linux-x64",
    source: "store",
    path: null,
    folder: null,
    stableDate: null,
    nextStableDate: null,
    installedAt: new Date(0).toISOString(),
    condition: "ok",
    problem: null,
  };
}

const releases = loadReleases();

describe("applyEngineRelease", () => {
  it("lists the majors of the release files", () => {
    expect(releaseMajors()).toEqual([131, 141, 152, 159]);
  });

  it("sets every release field of a Windows desktop from the 152 file and the engine version", () => {
    const release = releases.get(152)!;
    const config = applyEngineRelease(sampleDesktopConfig(), engine("152.0.7977.60"));
    expect(config.chromeVersion).toBe("152.0.7977.60");
    expect(config.navigator.userAgent).toBe(release.userAgent.Windows);
    expect(config.navigator.appVersion).toBe(release.userAgent.Windows.replace(/^Mozilla\//, ""));
    expect(config.navigator.userAgentData.brands).toEqual(release.brands);
    expect(config.navigator.userAgentData.fullVersionList).toEqual([
      { brand: "Chromium", version: "152.0.7977.60" },
      { brand: "Not?A_Brand", version: "24.0.0.0" }, // publish-audit: allow version string
      { brand: "Google Chrome", version: "152.0.7977.60" },
    ]);
    expect(config.plugins).toEqual(release.plugins.desktop);
    expect(config.mimeTypes).toEqual(release.mimeTypes.desktop);
    expect(config.tls.templateId).toBe("chrome-152-win-x64");
  });

  it("takes the mobile lists and the Android user agent for a phone", () => {
    const release = releases.get(141)!;
    const config = applyEngineRelease(sampleMobileConfig(), engine("141.0.7390.54"));
    expect(config.navigator.userAgent).toBe(release.userAgent.Android);
    expect(config.plugins).toEqual(release.plugins.mobile);
    expect(config.tls.templateId).toBe("chrome-141-android-arm64");
  });

  it("keeps every machine fact of the device", () => {
    const device = sampleDesktopConfig();
    const config = applyEngineRelease(device, engine("152.0.7977.54"));
    expect({ ...config, chromeVersion: "", navigator: null, plugins: [], mimeTypes: [], tls: null }).toEqual({
      ...device,
      chromeVersion: "",
      navigator: null,
      plugins: [],
      mimeTypes: [],
      tls: null,
    });
    expect(config.navigator.platform).toBe(device.navigator.platform);
    expect(config.navigator.userAgentData.platformVersion).toBe(device.navigator.userAgentData.platformVersion);
  });

  it("refuses an engine major with no release file", () => {
    expect(() => applyEngineRelease(sampleDesktopConfig(), engine("150.0.7871.20"))).toThrow(/no Chrome release 150/);
  });

  it("refuses a platform no release file covers", () => {
    const device = sampleDesktopConfig();
    device.navigator.userAgentData.platform = "Chrome OS";
    expect(() => applyEngineRelease(device, engine("152.0.7977.54"))).toThrow(/"Chrome OS"/);
  });
});
