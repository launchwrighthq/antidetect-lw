// On a Linux host with two GPUs, Chrome takes the discrete GPU as its Vulkan
// device while the compositor draws the screen on the other one. With ANGLE on
// Vulkan (engineCommand.ts, LINUX_VULKAN_ANGLE_FEATURES) every window frame is
// then drawn on the wrong GPU, and the copy to the display GPU can flicker and
// freeze the desktop under Wayland on a host with an Intel and an NVIDIA GPU.
// ANGLE ignores a device preference, so the Vulkan loader filter keeps only the
// display GPU's driver. Skia, ANGLE and WebGPU then share that GPU.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const VULKAN_DRIVER_SELECT = "VK_LOADER_DRIVERS_SELECT";

// PCI vendor id to the loader's driver manifest name patterns.
const VENDOR_DRIVERS: Readonly<Record<string, string>> = {
  "0x8086": "*intel*",
  "0x1002": "*radeon*,*amd*",
  "0x10de": "*nvidia*",
};

const DEFAULT_DRM_ROOT = "/sys/class/drm";

function readOptional(path: string): string | null {
  try {
    return readFileSync(path, "utf8").trim();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw new Error(`cannot read ${path}: ${(error as Error).message}`, { cause: error });
  }
}

function listOptional(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw new Error(`cannot list ${dir}: ${(error as Error).message}`, { cause: error });
  }
}

// The PCI vendor of the GPU that drives a connected display, or null when no
// single one does. Two vendors with connected displays fall back to the boot GPU.
export function displayGpuVendor(drmRoot: string = DEFAULT_DRM_ROOT): string | null {
  const entries = listOptional(drmRoot);
  const cards = entries.filter((name) => /^card\d+$/.test(name));
  const vendorOf = (card: string) => readOptional(join(drmRoot, card, "device", "vendor"));
  const connected = new Set<string>();
  for (const card of cards) {
    const lit = entries.some(
      (name) => name.startsWith(`${card}-`) && readOptional(join(drmRoot, name, "status")) === "connected",
    );
    const vendor = lit ? vendorOf(card) : null;
    if (vendor) connected.add(vendor);
  }
  if (connected.size === 1) return [...connected][0]!;
  const boot = cards.find((card) => readOptional(join(drmRoot, card, "device", "boot_vga")) === "1");
  return boot ? vendorOf(boot) : null;
}

// The environment that a launch on the Vulkan backend adds. A filter already in
// the environment is the user's choice and passes through unchanged.
export function vulkanDriverEnv(
  env: NodeJS.ProcessEnv = process.env,
  drmRoot: string = DEFAULT_DRM_ROOT,
): Record<string, string> {
  if (env[VULKAN_DRIVER_SELECT] !== undefined) return {};
  const vendor = displayGpuVendor(drmRoot);
  const drivers = vendor ? VENDOR_DRIVERS[vendor] : undefined;
  return drivers ? { [VULKAN_DRIVER_SELECT]: drivers } : {};
}
