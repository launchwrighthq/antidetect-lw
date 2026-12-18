// The TypeScript and Python readers give equal output for every device (spec D1
// of the device-catalog spec, D12 of the hardware-leaks spec).

import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { gpuKey, loadDevices, loadProfiles, loadReleases, osKeyFor, render } from "../src/index.ts";

const PYTHON_DIR = join(import.meta.dirname, "..", "python");
const PYTHON_SIDE = `
import json, sys
sys.path.insert(0, sys.argv[1])
import antidetect_device_catalog as c
profiles = c.load_profiles()
def render_or_error(entry):
    try:
        return c.render(entry, 131, profiles=profiles)
    except c.CatalogError as err:
        return {"error": str(err)}
out = {}
for entry in c.load_devices(include_retired=True):
    found = c.profiles_for(entry, profiles)
    out[entry["id"]] = {
        "osKey": found.os_key,
        "gpuKey": found.gpu_key,
        "complete": c.is_complete(entry, profiles),
        "141": c.render(entry, 141, profiles=profiles),
        "152": c.render(entry, 152, profiles=profiles),
        "131": render_or_error(entry),
    }
print(json.dumps(out, ensure_ascii=False))
`;

function renderOrError(run: () => unknown): unknown {
  try {
    return run();
  } catch (error) {
    return { error: (error as Error).message };
  }
}

describe("the TypeScript and Python readers", () => {
  const python = JSON.parse(
    execFileSync("python3", ["-I", "-c", PYTHON_SIDE, PYTHON_DIR], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }),
  ) as Record<string, Record<string, unknown>>;
  const devices = loadDevices();
  const releases = loadReleases();
  const profiles = loadProfiles();

  it("see the same devices", () => {
    expect(Object.keys(python).sort()).toEqual(devices.map((device) => device.id).sort());
  });

  it.each(devices.map((device) => [device.id, device] as const))("join and render %s the same way", (id, device) => {
    const side = python[id]!;
    expect(osKeyFor(device, profiles.osKeys)).toBe(side.osKey);
    expect(gpuKey(device.device.webgl.unmaskedRenderer)).toBe(side.gpuKey);
    expect(device.complete).toBe(side.complete);
    expect(render(device, 141, releases, profiles)).toEqual(side["141"]);
    expect(render(device, 152, releases, profiles)).toEqual(side["152"]);
    expect(renderOrError(() => render(device, 131, releases, profiles))).toEqual(side["131"]);
  });
});
