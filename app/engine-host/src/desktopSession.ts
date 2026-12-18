// Whether the core runs inside the desktop session of a person (agent-display
// spec 2.8). The live move and a visible window need one; a server or a
// container has none and keeps the private screen.

import { statSync } from "node:fs";

export interface DesktopSessionHost {
  platform: NodeJS.Platform;
  env: NodeJS.ProcessEnv;
  // The uid of this process, and the owner of /dev/console, which macOS gives
  // to the user at the login window. null where the platform has none.
  uid: number | null;
  consoleOwner(): number | null;
}

export function currentDesktopSessionHost(): DesktopSessionHost {
  return {
    platform: process.platform,
    env: process.env,
    uid: typeof process.getuid === "function" ? process.getuid() : null,
    consoleOwner: () => statSync("/dev/console", { throwIfNoEntry: false })?.uid ?? null,
  };
}

// The reason this host has no desktop session, or null when it has one.
export function desktopSessionGap(host: DesktopSessionHost = currentDesktopSessionHost()): string | null {
  switch (host.platform) {
    case "linux":
      return host.env.WAYLAND_DISPLAY || host.env.DISPLAY ? null : "the core environment has no WAYLAND_DISPLAY and no DISPLAY";
    case "darwin":
      return host.uid !== null && host.consoleOwner() === host.uid ? null : "the user of the core is not logged in at the macOS console";
    case "win32":
      // Session 0 runs services and has no desktop. A service account name ends with $.
      return host.env.SESSIONNAME === "Services" || host.env.USERNAME?.endsWith("$")
        ? "the core runs as a Windows service, in session 0"
        : null;
    default:
      return `the host is ${host.platform}, which has no supported desktop`;
  }
}
