// The KWin scripts of the core on KDE Plasma 6 Wayland. The placement script sets frameGeometry
// of each window whose resourceClass is a profile's linuxWindowClass (window-synchronizer spec
// 2.10). The script unloads itself over D-Bus at its end. KWin runs a loaded script
// asynchronously, so the self-unload is the only sign that the script reached its end.

import type { WindowBounds } from "@antidetect/contracts";

export interface KwinPlacement {
  windowClass: string;
  bounds: WindowBounds;
}

// name is the KWin plugin name that loads the script and that the script unloads.
export interface KwinScript {
  name: string;
  source: string;
}

export const KWIN_SCRIPT_NAME = "antidetect-lw-arrange";

const WINDOW_CLASS_PATTERN = /^[A-Za-z0-9._-]{1,128}$/;

function checkedClass(windowClass: string): string {
  if (!WINDOW_CLASS_PATTERN.test(windowClass)) {
    throw new Error(`kwin script: window class ${JSON.stringify(windowClass)} is not a plain class name`);
  }
  return windowClass;
}

function checkedBounds(bounds: WindowBounds, owner: string): WindowBounds {
  const { x, y, width, height } = bounds;
  if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) {
    throw new Error(`kwin script: bounds of ${owner} are not a finite positive rectangle`);
  }
  return { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) };
}

function checkedPlacement(entry: KwinPlacement): KwinPlacement {
  return { windowClass: checkedClass(entry.windowClass), bounds: checkedBounds(entry.bounds, entry.windowClass) };
}

function selfUnload(name: string): string {
  return `callDBus("org.kde.KWin", "/Scripting", "org.kde.kwin.Scripting", "unloadScript", ${JSON.stringify(name)});`;
}

export function kwinScript(entries: KwinPlacement[]): string {
  const placements = entries.map(checkedPlacement);
  return [
    `const placements = ${JSON.stringify(placements)};`,
    "for (const window of workspace.windowList()) {",
    "  const entry = placements.find((p) => p.windowClass === String(window.resourceClass));",
    "  if (!entry) continue;",
    "  window.frameGeometry = { x: entry.bounds.x, y: entry.bounds.y, width: entry.bounds.width, height: entry.bounds.height };",
    "}",
    selfUnload(KWIN_SCRIPT_NAME),
    "",
  ].join("\n");
}
