import { describe, expect, it } from "vitest";
import {
  deviceFacets,
  emptyDeviceFilter,
  filterDevices,
  majorVersion,
} from "../src/screens/deviceFilter.ts";
import { sampleDevices } from "./fakeClient.ts";

describe("filterDevices", () => {
  const devices = sampleDevices();

  it("returns every device for the empty filter", () => {
    expect(filterDevices(devices, emptyDeviceFilter)).toHaveLength(2);
  });

  it("filters by OS", () => {
    const result = filterDevices(devices, { ...emptyDeviceFilter, os: "Android 15" });
    expect(result.map((device) => device.id)).toEqual(["dev-pixel"]);
  });

  it("filters by chrome major version", () => {
    const result = filterDevices(devices, { ...emptyDeviceFilter, chromeVersion: "141" });
    expect(result).toHaveLength(2);
  });

  it("filters fresh and stale apart", () => {
    expect(filterDevices(devices, { ...emptyDeviceFilter, freshness: "fresh" })).toHaveLength(1);
    expect(filterDevices(devices, { ...emptyDeviceFilter, freshness: "stale" })).toHaveLength(1);
  });

  it("searches the class and source", () => {
    expect(filterDevices(devices, { ...emptyDeviceFilter, search: "pixel" })).toHaveLength(1);
    expect(filterDevices(devices, { ...emptyDeviceFilter, search: "generator" })).toHaveLength(1);
  });
});

describe("facets", () => {
  it("reduces a chrome version to its major", () => {
    expect(majorVersion("141.0.7390.54")).toBe("141");
  });

  it("lists the distinct values for each facet", () => {
    const facets = deviceFacets(sampleDevices());
    expect(facets.os).toEqual(["Android 15", "Windows 11"]);
    expect(facets.deviceClass).toEqual(["Pixel phone", "Windows laptop"]);
    expect(facets.chromeVersion).toEqual(["141"]);
  });
});
