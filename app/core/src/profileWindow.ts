// The browser window of one profile (spec D37, D40): its title, frame color
// and first size. A mobile profile opens in a phone-shaped window; the engine
// scales the page to fit, so the user can resize it and the page still reads
// the phone size. A desktop profile opens at the claimed available screen size
// (hardware-leaks spec D2); the engine keeps the page inside that cap (D1).

import { profileColor, type DeviceConfig } from "@antidetect/contracts";
import type { EngineWindow } from "@antidetect/engine-host";

// An estimate of the tab strip and toolbar height of a desktop Chromium window,
// in screen pixels at scale 1. Added so the page area starts near phone height;
// the engine scales the page to whatever area the window gives it.
const BROWSER_FRAME_HEIGHT = 88;

export interface WindowProfile {
  id: string;
  name: string;
  color?: string | null;
}

export function profileWindow(
  profile: WindowProfile,
  config: DeviceConfig,
  linuxClass: string | null,
): EngineWindow {
  const mobile = config.navigator.userAgentData.mobile;
  return {
    title: profile.name,
    color: profileColor(profile.id, profile.color),
    size: mobile
      ? { width: config.screen.width, height: config.screen.availHeight + BROWSER_FRAME_HEIGHT }
      : { width: config.screen.availWidth, height: config.screen.availHeight },
    linuxClass,
  };
}

// The private screen of a hidden launch at scale 1 (hidden-display spec 2.4, D4):
// the device screen, grown to fit the first window.
export function hiddenScreen(config: DeviceConfig, window: EngineWindow): { width: number; height: number } {
  const size = window.size ?? { width: 0, height: 0 };
  return {
    width: Math.max(config.screen.width, size.width),
    height: Math.max(config.screen.height, size.height),
  };
}

// The page area of a desktop window at the claimed available size, in CSS pixels. dropFiles uses it
// only when it cannot read the real viewport from the page (agent-control 2.11).
export function viewportEstimate(config: DeviceConfig): { width: number; height: number } {
  return { width: config.screen.availWidth, height: config.screen.availHeight - BROWSER_FRAME_HEIGHT };
}
