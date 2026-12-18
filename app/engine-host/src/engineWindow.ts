// How a profile's browser window identifies itself (spec D37): the profile name
// at the end of every window title, the profile color on the window frame, the first
// window size, and on Linux a window class that maps to the profile's own dock
// icon. None of these reach a web page.

export interface EngineWindow {
  title: string;
  // #RRGGBB.
  color: string;
  // The first window size in screen pixels; null opens the window maximized.
  size: { width: number; height: number } | null;
  // The Linux window class (Wayland app id); null keeps the engine default.
  linuxClass: string | null;
}

export function engineWindowArgs(window: EngineWindow): string[] {
  const args = [
    `--antidetect-profile-name=${window.title}`,
    // The engine tints only the window frame and the tab strip with it.
    `--antidetect-profile-color=${window.color}`,
    window.size ? `--window-size=${window.size.width},${window.size.height}` : "--start-maximized",
  ];
  if (window.linuxClass) args.push(`--class=${window.linuxClass}`);
  return args;
}
