// The random pool on a host that backs few claims (hardware-leaks spec D9, A4).
// The shipped catalog meets the recorded SwiftShader host: every complete
// device stays in the pool, and the machine checks name the shortfalls. The
// mocked randomInt walks the pool once, so each draw lands on the next row.

import { randomInt } from "node:crypto";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { describe, expect, it, vi } from "vitest";
import { createMachineChecks, deviceFit, type DeviceDb } from "../src/index.ts";
import { randomDeviceId, withCatalog } from "../src/deviceCatalog.ts";
import { deviceCatalog } from "../src/hardwarePresets.ts";
import { readHostFixture, sameOnEveryBackend } from "./support/hostRecords.ts";

vi.mock("node:crypto", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:crypto")>();
  return { ...actual, randomInt: vi.fn() };
});

const fixture = { capabilities: sameOnEveryBackend(await readHostFixture("host-swiftshader")) };

const empty: DeviceDb = { getConfig: () => null, getRow: () => null, listRows: () => [], close: () => {} };

describe("the random pool of the shipped catalog on the SwiftShader host", () => {
  const devices = withCatalog(empty, deviceCatalog);
  const complete = devices.listRows().filter((row) => row.complete);

  it("draws every complete device, those with shortfalls included", () => {
    let next = 0;
    vi.mocked(randomInt as (max: number) => number).mockImplementation((max: number) => next++ % max);
    const drawn = new Set(complete.map(() => randomDeviceId(devices)));

    expect(complete.length).toBeGreaterThan(0);
    expect([...drawn].sort()).toEqual(complete.map((row) => row.id).sort());
    const host = { capabilities: fixture.capabilities, problem: null, fontKeys: new Set<string>() };
    expect(complete.filter((row) => deviceFit(row.config, host).shortfalls.length > 0)).toHaveLength(complete.length);
  });

  it("counts the same complete devices in the machine checks and names the GPU shortfalls", async () => {
    const report = await createMachineChecks({
      hostCompatibility: { state: async () => ({ capabilities: fixture.capabilities, problem: null }), fitter: async () => () => ({ shortfalls: [] }) },
      fontStoreDir: join(tmpdir(), "antidetect-no-font-store"),
      deviceDb: devices,
    }).report();

    expect(report.completeDevices).toBe(complete.length);
    const failed = report.checks.filter((check) => !check.pass).map((check) => check.id);
    expect(failed).toEqual(expect.arrayContaining(["webgl-limits", "webgpu", "fonts"]));
    expect(report.checks.find((check) => check.id === "webgpu")!.shortfalls[0]!.what).toMatch(/SwiftShader/);
  });
});
