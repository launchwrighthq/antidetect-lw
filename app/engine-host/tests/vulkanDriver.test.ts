import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { displayGpuVendor, vulkanDriverEnv } from "../src/vulkanDriver.ts";

// A fake /sys/class/drm: cards with a PCI vendor and boot_vga, and connectors
// with a status, as on a hybrid Intel and NVIDIA laptop (Intel eDP connected, NVIDIA HDMI not).
function card(root: string, name: string, vendor: string, bootVga: "0" | "1"): void {
  mkdirSync(join(root, name, "device"), { recursive: true });
  writeFileSync(join(root, name, "device", "vendor"), `${vendor}\n`);
  writeFileSync(join(root, name, "device", "boot_vga"), `${bootVga}\n`);
}

function connector(root: string, name: string, status: "connected" | "disconnected"): void {
  mkdirSync(join(root, name), { recursive: true });
  writeFileSync(join(root, name, "status"), `${status}\n`);
}

describe("vulkanDriverEnv", () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "drm-"));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("keeps the driver of the GPU that drives the connected display", () => {
    card(root, "card0", "0x10de", "0");
    connector(root, "card0-HDMI-A-1", "disconnected");
    card(root, "card1", "0x8086", "1");
    connector(root, "card1-eDP-1", "connected");
    expect(displayGpuVendor(root)).toBe("0x8086");
    expect(vulkanDriverEnv({}, root)).toEqual({ VK_LOADER_DRIVERS_SELECT: "*intel*" });
  });

  it("takes the boot GPU when displays hang on two vendors", () => {
    card(root, "card0", "0x1002", "0");
    connector(root, "card0-DP-1", "connected");
    card(root, "card1", "0x10de", "1");
    connector(root, "card1-HDMI-A-1", "connected");
    expect(vulkanDriverEnv({}, root)).toEqual({ VK_LOADER_DRIVERS_SELECT: "*nvidia*" });
  });

  it("leaves a filter that the environment already sets", () => {
    card(root, "card0", "0x8086", "1");
    connector(root, "card0-eDP-1", "connected");
    expect(vulkanDriverEnv({ VK_LOADER_DRIVERS_SELECT: "*nvidia*" }, root)).toEqual({});
  });

  it("adds nothing on a host with no DRM devices or an unknown vendor", () => {
    expect(vulkanDriverEnv({}, join(root, "missing"))).toEqual({});
    card(root, "card0", "0x1234", "1");
    connector(root, "card0-DP-1", "connected");
    expect(vulkanDriverEnv({}, root)).toEqual({});
  });
});
