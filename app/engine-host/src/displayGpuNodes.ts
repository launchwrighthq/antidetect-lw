// The DRM nodes of the GPU that drives the display (hidden-display spec 2.2
// step 1, D3). The private compositor sees only these two nodes, so it renders
// on the GPU of a visible launch and not on the first render node it opens.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { displayGpuVendor } from "./vulkanDriver.ts";

export interface DrmNodes {
  card: string;
  render: string;
}

const DEFAULT_DRM_ROOT = "/sys/class/drm";
const DEFAULT_DEV_ROOT = "/dev/dri";

// The card of the display vendor that drives a connected display, else its
// boot card, else its first card. The render node shares the card's PCI device.
export function displayGpuNodes(drmRoot: string = DEFAULT_DRM_ROOT, devRoot: string = DEFAULT_DEV_ROOT): DrmNodes | null {
  const vendor = displayGpuVendor(drmRoot);
  if (!vendor) return null;
  const entries = listOptional(drmRoot);
  const cards = entries.filter(
    (name) => /^card\d+$/.test(name) && readOptional(join(drmRoot, name, "device", "vendor")) === vendor,
  );
  const lit = (card: string) =>
    entries.some((name) => name.startsWith(`${card}-`) && readOptional(join(drmRoot, name, "status")) === "connected");
  const boot = (card: string) => readOptional(join(drmRoot, card, "device", "boot_vga")) === "1";
  const card = cards.find(lit) ?? cards.find(boot) ?? cards[0];
  if (!card) return null;
  const render = listOptional(join(drmRoot, card, "device", "drm")).find((name) => /^renderD\d+$/.test(name));
  return render ? { card: join(devRoot, card), render: join(devRoot, render) } : null;
}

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
