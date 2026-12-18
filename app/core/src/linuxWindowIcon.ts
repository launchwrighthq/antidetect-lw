// The dock and overview icon of a profile's browser window on Linux (spec D37).
// GNOME and KDE pick a window's icon from the desktop entry whose
// StartupWMClass matches the window class (the Wayland app id), so each profile
// gets its own class, a desktop entry and an SVG: the browser emblem in a ring of
// the profile color with a badge of the profile initials. The entry is visible and
// its command launches the profile, because GNOME offers Pin to Dash only for an
// entry that should_show() (spec R59, A28).

import { readFileSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { profileColor, profileInitials } from "@antidetect/contracts";
import type { WindowProfile } from "./profileWindow.ts";

const EMBLEM_PATH = fileURLToPath(new URL("../assets/browser-emblem.png", import.meta.url));
const LAUNCHER_PATH = fileURLToPath(new URL("../bin/launch-profile.mjs", import.meta.url));

export interface LinuxWindowIconPaths {
  // Holds the generated SVG icons.
  iconDir: string;
  // The XDG applications folder that the desktop shell reads.
  applicationsDir: string;
}

// The command a desktop entry runs: this core's own Node runtime, the launcher
// script, and the core URL the launcher posts to.
export interface LinuxProfileLauncher {
  nodePath: string;
  scriptPath: string;
  coreUrl: string;
}

export function defaultLinuxWindowIconPaths(dataRoot: string): LinuxWindowIconPaths {
  const dataHome = process.env.XDG_DATA_HOME || join(homedir(), ".local", "share");
  return { iconDir: join(dataRoot, "window-icons"), applicationsDir: join(dataHome, "applications") };
}

export function defaultLinuxProfileLauncher(coreUrl: string): LinuxProfileLauncher {
  return { nodePath: process.execPath, scriptPath: LAUNCHER_PATH, coreUrl };
}

// One Exec argument under the Desktop Entry quoting rules: a quoted argument
// escapes " ` $ and \ with a backslash, the string level then doubles every
// backslash, and a literal % is written %%.
export function desktopExecArg(arg: string): string {
  const plain = /^[A-Za-z0-9_/.:=+@,-]+$/.test(arg);
  const quoted = plain ? arg : `"${arg.replace(/(["`$\\])/g, "\\$1")}"`;
  return quoted.replace(/\\/g, "\\\\").replace(/%/g, "%%");
}

export function linuxWindowClass(profileId: string): string {
  return `antidetect-lw-${profileId.slice(0, 8)}`;
}

function escapeXml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export function windowIconSvg(profile: WindowProfile, emblemPng: Buffer): string {
  const color = profileColor(profile.id, profile.color);
  const initials = escapeXml(profileInitials(profile.name));
  const emblem = `data:image/png;base64,${emblemPng.toString("base64")}`;
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="256" height="256" viewBox="0 0 256 256">',
    `<circle cx="128" cy="128" r="120" fill="none" stroke="${color}" stroke-width="14"/>`,
    `<image x="22" y="22" width="212" height="212" xlink:href="${emblem}"/>`,
    `<circle cx="188" cy="188" r="62" fill="${color}" stroke="#FFFFFF" stroke-width="8"/>`,
    `<text x="188" y="188" dy="0.35em" text-anchor="middle" font-family="DejaVu Sans, Noto Sans, Arial, sans-serif" font-weight="700" font-size="58" fill="#FFFFFF">${initials}</text>`,
    "</svg>",
  ].join("\n");
}

function desktopEntry(profile: WindowProfile, iconPath: string, launcher: LinuxProfileLauncher): string {
  const name = profile.name.replace(/[\r\n]+/g, " ");
  const exec = [launcher.nodePath, launcher.scriptPath, profile.id, launcher.coreUrl].map(desktopExecArg).join(" ");
  return [
    "[Desktop Entry]",
    "Type=Application",
    `Name=${name} (Antidetect LW)`,
    `Exec=${exec}`,
    `Icon=${iconPath}`,
    "Terminal=false",
    "Categories=Network;WebBrowser;",
    `StartupWMClass=${linuxWindowClass(profile.id)}`,
    "",
  ].join("\n");
}

// Write the icon and the desktop entry, and return the window class to launch
// with. Rewritten at every launch, so a renamed or recolored profile updates.
export async function writeLinuxWindowIcon(
  profile: WindowProfile,
  paths: LinuxWindowIconPaths,
  launcher: LinuxProfileLauncher,
): Promise<string> {
  await mkdir(paths.iconDir, { recursive: true });
  await mkdir(paths.applicationsDir, { recursive: true });
  const iconPath = join(paths.iconDir, `${profile.id}.svg`);
  await writeFile(iconPath, windowIconSvg(profile, readFileSync(EMBLEM_PATH)));
  const entryPath = join(paths.applicationsDir, `${linuxWindowClass(profile.id)}.desktop`);
  await writeFile(entryPath, desktopEntry(profile, iconPath, launcher));
  return linuxWindowClass(profile.id);
}

export async function removeLinuxWindowIcon(profileId: string, paths: LinuxWindowIconPaths): Promise<void> {
  await rm(join(paths.iconDir, `${profileId}.svg`), { force: true });
  await rm(join(paths.applicationsDir, `${linuxWindowClass(profileId)}.desktop`), { force: true });
}
