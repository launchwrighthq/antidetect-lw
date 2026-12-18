import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { displayGpuNodes } from "../src/displayGpuNodes.ts";

// A fake /sys/class/drm of a hybrid Intel and NVIDIA laptop: each card has its own
// render node, and one card drives the built-in eDP panel.
function card(root: string, name: string, vendor: string, bootVga: "0" | "1", render: string | null): void {
  const nodes = join(root, name, "device", "drm");
  mkdirSync(join(nodes, name), { recursive: true });
  if (render) mkdirSync(join(nodes, render));
  writeFileSync(join(root, name, "device", "vendor"), `${vendor}\n`);
  writeFileSync(join(root, name, "device", "boot_vga"), `${bootVga}\n`);
}

function connector(root: string, name: string, status: "connected" | "disconnected"): void {
  mkdirSync(join(root, name), { recursive: true });
  writeFileSync(join(root, name, "status"), `${status}\n`);
}

describe("displayGpuNodes", () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "drm-nodes-"));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("maps the display GPU to its card and the render node of the same device", () => {
    card(root, "card0", "0x8086", "1", "renderD128");
    connector(root, "card0-eDP-1", "connected");
    card(root, "card1", "0x10de", "0", "renderD129");
    connector(root, "card1-HDMI-A-1", "disconnected");
    expect(displayGpuNodes(root, "/dev/dri")).toEqual({ card: "/dev/dri/card0", render: "/dev/dri/renderD128" });
  });

  it("takes the NVIDIA nodes when the NVIDIA GPU drives the only display", () => {
    card(root, "card0", "0x8086", "1", "renderD128");
    connector(root, "card0-eDP-1", "disconnected");
    card(root, "card1", "0x10de", "0", "renderD129");
    connector(root, "card1-HDMI-A-1", "connected");
    expect(displayGpuNodes(root, "/dev/dri")).toEqual({ card: "/dev/dri/card1", render: "/dev/dri/renderD129" });
  });

  it("returns null with no DRM devices or a card without a render node", () => {
    expect(displayGpuNodes(join(root, "missing"))).toBeNull();
    card(root, "card0", "0x8086", "1", null);
    connector(root, "card0-eDP-1", "connected");
    expect(displayGpuNodes(root)).toBeNull();
  });
});
