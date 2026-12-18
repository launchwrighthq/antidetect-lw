// Whether an engine build has the live move (agent-display spec 2.3, D9). The
// version number does not tell it: 159.0.8154.58 is republished with the move.
// The code that reads --antidetect-off-desktop holds the switch name as a
// string, so the file that holds that code is the signal. A release and a local
// build carry it with no extra step. An older build lacks it, and it would open
// its window on the desktop at a hidden launch.

import { createReadStream, existsSync, readdirSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { OFF_DESKTOP_SWITCH } from "@antidetect/contracts";

export const LIVE_MOVE_MARKER = OFF_DESKTOP_SWITCH.replace(/^--/, "");

// The files that can hold the switch code: the browser library of Windows and
// macOS, and the ui_base library of a component (dev) build.
export function liveMoveCandidates(binary: string, platform: NodeJS.Platform): string[] {
  const dir = dirname(binary);
  switch (platform) {
    case "win32":
      return [join(dir, "chrome.dll"), join(dir, "ui_base.dll")];
    case "darwin":
      return [binary, ...macFrameworkBinaries(binary)];
    default:
      return [binary, join(dir, "libui_base.so")];
  }
}

// <App>.app/Contents/MacOS/<App> loads <App>.app/Contents/Frameworks/<Name>.framework/<Name>.
function macFrameworkBinaries(binary: string): string[] {
  const frameworks = join(dirname(dirname(binary)), "Frameworks");
  if (!existsSync(frameworks)) return [];
  return readdirSync(frameworks)
    .filter((name) => name.endsWith(".framework"))
    .map((name) => join(frameworks, name, basename(name, ".framework")));
}

// True when a file holds the needle. It reads in chunks and stops at the first hit.
export function fileHolds(path: string, needle: string): Promise<boolean> {
  const bytes = Buffer.from(needle, "latin1");
  return new Promise((resolve, reject) => {
    let tail = Buffer.alloc(0);
    const stream = createReadStream(path, { highWaterMark: 4 * 1024 * 1024 });
    stream.on("data", (chunk) => {
      const window = Buffer.concat([tail, chunk as Buffer]);
      if (window.includes(bytes)) {
        stream.destroy();
        resolve(true);
        return;
      }
      tail = window.subarray(Math.max(0, window.length - bytes.length + 1));
    });
    stream.on("error", (error) => reject(new Error(`reading engine file ${path} failed: ${error.message}`, { cause: error })));
    stream.on("end", () => resolve(false));
  });
}

export async function engineHasLiveMove(binary: string, platform: NodeJS.Platform = process.platform): Promise<boolean> {
  for (const candidate of liveMoveCandidates(binary, platform)) {
    if (existsSync(candidate) && (await fileHolds(candidate, LIVE_MOVE_MARKER))) return true;
  }
  return false;
}
