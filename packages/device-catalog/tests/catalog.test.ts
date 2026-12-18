import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { validateDeviceConfig } from "@antidetect/contracts";
import { RELEASE_FIELDS, availableMajors, isOffered, loadDevices, loadLaunchDates, loadReleases, render } from "../src/index.ts";

const FIXTURE_DIR = join(import.meta.dirname, "fixtures", "rendered-141");
const GOLDEN_IDS = [
  "google-pixel-9-android15",
  "dell-xps-15-9530-win11",
  "macbook-pro-14-m3-2023-macos15",
  "macbook-pro-14-m4-2024-macos15",
];

function hasPath(root: unknown, path: string): boolean {
  let node: unknown = root;
  for (const segment of path.split(".")) {
    if (typeof node !== "object" || node === null || !(segment in node)) return false;
    node = (node as Record<string, unknown>)[segment];
  }
  return true;
}

describe("the device files", () => {
  const devices = loadDevices();

  it("load 55 devices with unique ids", () => {
    expect(devices.length).toBe(55);
    expect(new Set(devices.map((device) => device.id)).size).toBe(55);
  });

  it("mark complete the 22 desktops and 26 phones with both profiles", () => {
    expect(devices.filter((device) => device.complete).map((device) => device.id)).toEqual([
      "asus-rog-strix-g16-g614jv-win11",
      "asus-zenbook-14-oled-ux3402za-win11",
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
      "lenovo-legion-5-16irx9-win11",
      "lenovo-thinkpad-t14-gen4-intel-win11",
      "lenovo-thinkpad-x1-carbon-gen11-ubuntu2404",
      "mac-mini-m2-2023-macos15",
      "macbook-air-15-m3-2024-macos14",
      "macbook-air-m1-2020-macos12",
      "macbook-air-m2-2022-macos13",
      "macbook-pro-14-m1-pro-2021-macos14",
      "macbook-pro-14-m2-pro-2023-macos15",
      "macbook-pro-14-m3-2023-macos15",
      "macbook-pro-14-m4-2024-macos15",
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
    ]);
  });

  it("hold no release field", () => {
    for (const device of devices) {
      for (const path of RELEASE_FIELDS) expect(hasPath(device.device, path), `${device.id} ${path}`).toBe(false);
    }
  });
});

describe("the release files", () => {
  const releases = loadReleases();

  it("hold Chrome 131, Chrome 141, Chrome 152 and Chrome 159", () => {
    expect(availableMajors(releases)).toEqual([131, 141, 152, 159]);
    expect(releases.get(141)!.fullVersion).toBe("141.0.7390.54");
  });

  it("hold the Android stable date of each major", () => {
    expect([...releases.values()].map((release) => [release.major, release.stableDate])).toEqual([
      [131, "2024-11-06"],
      [141, "2025-09-24"],
      [152, "2026-08-12"],
      [159, "2026-11-18"],
    ]);
  });

  it("give Chrome 131 the one curl_cffi Android target", () => {
    const release = releases.get(131)!;
    expect(release.fullVersion).toBe("131.0.6778.39");
    expect(release.brands.map((brand) => `${brand.brand} ${brand.version}`)).toEqual(["Google Chrome 131", "Chromium 131", "Not_A Brand 24"]);
    expect(release.impersonate).toEqual({ Windows: null, macOS: "chrome131", Linux: null, Android: "chrome131_android" });
    expect(releases.get(141)!.impersonate.Android).toBeNull();
    expect(releases.get(152)!.impersonate.Android).toBeNull();
  });

  it("give Chrome 152 its measured version, brand order and GREASE entry", () => {
    const release = releases.get(152)!;
    expect(release.fullVersion).toBe("152.0.7977.54");
    expect(release.brands).toEqual([
      { brand: "Chromium", version: "152" },
      { brand: "Not?A_Brand", version: "24" },
      { brand: "Google Chrome", version: "152" },
    ]);
    expect(release.fullVersionList[1]).toEqual({ brand: "Not?A_Brand", version: "24.0.0.0" });
  });

  it("give Chrome 159 its measured version, brand order and GREASE entry", () => {
    const release = releases.get(159)!;
    expect(release.fullVersion).toBe("159.0.8154.58");
    expect(release.brands).toEqual([
      { brand: "Google Chrome", version: "159" },
      { brand: "Not/A)Brand", version: "8" },
      { brand: "Chromium", version: "159" },
    ]);
    expect(release.fullVersionList[1]).toEqual({ brand: "Not/A)Brand", version: "8.0.0.0" });
  });
});

describe("render", () => {
  const devices = loadDevices();
  const releases = loadReleases();

  it.each(GOLDEN_IDS)("renders %s at 141 equal to its golden fixture", (id) => {
    const device = devices.find((item) => item.id === id)!;
    const expected: unknown = JSON.parse(readFileSync(join(FIXTURE_DIR, `${id}.json`), "utf8"));
    expect(render(device, 141, releases)).toEqual(expected);
  });

  it.each([141, 152])("gives a valid device config for all 55 devices at %i", (major) => {
    for (const device of devices) {
      const config = render(device, major, releases);
      expect(validateDeviceConfig(config).errors, device.id).toEqual([]);
      expect(config.chromeVersion).toBe(releases.get(major)!.fullVersion);
    }
  });

  it("refuses a major with no release file and lists the known majors", () => {
    expect(() => render(devices[0]!, 150, releases)).toThrow(
      "no Chrome release 150 in the device catalog; available: 131, 141, 152",
    );
  });

  it("renders at 131 every device but the six phones that launched later", () => {
    const launchDates = loadLaunchDates();
    const release = releases.get(131)!;
    const refused = devices.filter((device) => !isOffered(device, release, launchDates)).map((device) => device.id);
    expect(refused).toEqual([
      "google-pixel-10-android16",
      "google-pixel-10-pro-android16",
      "google-pixel-10-pro-xl-android16",
      "oneplus-13r-android15",
      "samsung-galaxy-s25-android15",
      "samsung-galaxy-s25-ultra-android15",
    ]);
    for (const device of devices) {
      if (refused.includes(device.id)) {
        expect(() => render(device, 131, releases), device.id).toThrow(`${device.id} launched 2025-`);
      } else {
        expect(validateDeviceConfig(render(device, 131, releases)).errors, device.id).toEqual([]);
      }
    }
  });

  it("names both dates and the majors that offer the phone", () => {
    const device = devices.find((item) => item.id === "google-pixel-10-android16")!;
    expect(() => render(device, 131, releases)).toThrow(
      "google-pixel-10-android16 launched 2025-08-28, after Chrome 131 reached stable (2024-11-06); offered at: 141, 152, 159",
    );
  });

  it("gives every phone a launch date", () => {
    const phones = devices.filter((device) => device.class === "mobile").map((device) => device.id);
    expect([...loadLaunchDates().keys()].sort()).toEqual(phones.sort());
  });

  it("leaves the device file unchanged", () => {
    const device = devices[0]!;
    const before = JSON.stringify(device);
    render(device, 152, releases).navigator.languages.push("xx");
    expect(JSON.stringify(device)).toBe(before);
  });
});
