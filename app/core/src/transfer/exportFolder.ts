// The export destination of profile-backup-transfer spec 2.15 (D14): the OS
// Downloads folder, and the file name rule of a manual export.

import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";

export const EXPORT_EXTENSION = ".adprofile";
export const PARTIAL_SUFFIX = ".partial";

// The XDG_DOWNLOAD_DIR line of ~/.config/user-dirs.dirs, such as
// XDG_DOWNLOAD_DIR="$HOME/Downloads". A relative or unparsable value gives null.
export function parseXdgDownloadDir(text: string, home: string): string | null {
  const match = /^\s*XDG_DOWNLOAD_DIR\s*=\s*"([^"]*)"\s*$/m.exec(text);
  if (!match) return null;
  const value = match[1]!.replace(/^\$HOME(?=\/|$)/, home);
  return isAbsolute(value) ? value : null;
}

function readUserDirs(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw new Error(`cannot read ${path} to find the Downloads folder`, { cause: error });
  }
}

export interface DownloadsFolderInput {
  home?: string;
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
}

export function defaultExportFolder(input: DownloadsFolderInput = {}): string {
  const home = input.home ?? homedir();
  const platform = input.platform ?? process.platform;
  const env = input.env ?? process.env;
  const fallback = join(home, "Downloads");
  if (platform !== "linux") return fallback;
  const configHome = env.XDG_CONFIG_HOME && isAbsolute(env.XDG_CONFIG_HOME) ? env.XDG_CONFIG_HOME : join(home, ".config");
  const text = readUserDirs(join(configHome, "user-dirs.dirs"));
  return (text === null ? null : parseXdgDownloadDir(text, home)) ?? fallback;
}

function localDate(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

// Lower case, spaces as hyphens. A path separator or a character that Windows
// refuses in a file name also becomes a hyphen, so the name stays in the folder.
function fileStem(profileName: string): string {
  const stem = profileName
    .toLowerCase()
    .trim()
    .replace(/\s+/g, "-")
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, "-")
    .replace(/^\.+/, "");
  return stem.length > 0 ? stem : "profile";
}

// The base name of a new export in folder. A name taken by a file or by the
// .partial of a running export gets -2, -3 and so on.
export function exportFileName(profileName: string, date: Date, folder: string): string {
  const base = `${fileStem(profileName)}-${localDate(date)}`;
  const taken = (name: string): boolean =>
    existsSync(join(folder, name)) || existsSync(join(folder, `${name}${PARTIAL_SUFFIX}`));
  let name = `${base}${EXPORT_EXTENSION}`;
  for (let counter = 2; taken(name); counter += 1) name = `${base}-${counter}${EXPORT_EXTENSION}`;
  return name;
}
