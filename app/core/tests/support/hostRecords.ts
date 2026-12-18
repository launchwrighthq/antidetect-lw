// The host capability records of tests/fixtures. host-swiftshader.json is a
// record of probe version 2, with one backend. host-linux-hybrid.json is a
// record of probe version 3, with the default and the vulkan backend.

import { readFile } from "node:fs/promises";
import type { HostCapabilities } from "../../src/index.ts";

export async function readHostFixture(name: "host-swiftshader" | "host-linux-hybrid"): Promise<HostCapabilities> {
  const text = await readFile(new URL(`../fixtures/${name}.json`, import.meta.url), "utf8");
  return (JSON.parse(text) as { capabilities: HostCapabilities }).capabilities;
}

// A test that does not cover the backend choice gives the vulkan backend the
// lists of the default one, so a webgpu device on Linux meets the same record.
export function sameOnEveryBackend(record: HostCapabilities): HostCapabilities {
  const { browserVersion: _version, vulkan: _vulkan, ...gpu } = record;
  return { ...record, vulkan: gpu };
}
