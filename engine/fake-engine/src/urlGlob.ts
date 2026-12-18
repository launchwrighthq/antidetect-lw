// The URL glob of the capture contract: "*" matches any run of characters,
// "/" included, every other character is literal, and the glob covers the
// whole URL.

import type { UrlGlob } from "@antidetect/contracts";

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function globMatches(glob: UrlGlob, url: string): boolean {
  const pattern = glob.split("*").map(escapeRegExp).join(".*");
  return new RegExp(`^${pattern}$`, "s").test(url);
}

export function anyGlobMatches(globs: UrlGlob[] | undefined, url: string): boolean {
  return globs === undefined || globs.some((glob) => globMatches(glob, url));
}
