// The link rules of spec 2.5 (D3, D7): which anchors of the link read the
// robot may click, which one it picks and where inside the box it clicks.

import type { Box } from "@antidetect/contracts";
import type { PageLink, Viewport } from "./linkRead.ts";
import type { SeededRandom } from "./seededRandom.ts";

export const MIN_LINK_SIDE_PX = 8;
export const CLICK_EDGE_PX = 2;
export const DOWNLOAD_EXTENSIONS = [".pdf", ".zip", ".exe", ".dmg", ".apk", ".msi"] as const;

export type LinkDropReason = "external" | "new_tab" | "scheme" | "fragment" | "download" | "denied" | "small" | "outside";

export interface LinkContext {
  // The hosts a link may lead to: the site host, or the list hosts on a search page.
  hosts: readonly string[];
  // The URL of the page that holds the link.
  pageUrl: string;
  viewport: Viewport;
  // English plus the profile language (WarmupPhraseSet.deny).
  denyPhrases: readonly string[];
}

function bareHost(host: string): string {
  return host.startsWith("www.") ? host.slice(4) : host;
}

export function isInternalHost(host: string, siteHost: string): boolean {
  return host === siteHost || host.endsWith(`.${bareHost(siteHost)}`);
}

// Lowercase with separators removed, so "Sign in", "sign-in" and "/signin" meet.
function compact(text: string): string {
  return text.toLowerCase().replace(/[\s\-_.+/%]+/g, "");
}

function decodedPath(url: URL): string {
  try {
    return decodeURIComponent(url.pathname);
  } catch (error) {
    if (error instanceof URIError) return url.pathname;
    throw error;
  }
}

export function matchesDenyPhrase(text: string, denyPhrases: readonly string[]): boolean {
  const subject = compact(text);
  return subject !== "" && denyPhrases.some((phrase) => {
    const needle = compact(phrase);
    return needle !== "" && subject.includes(needle);
  });
}

export function isDeniedPath(url: string, denyPhrases: readonly string[]): boolean {
  return matchesDenyPhrase(decodedPath(new URL(url)), denyPhrases);
}

function boxInside(box: Box, viewport: Viewport): boolean {
  return box.x >= 0 && box.y >= 0 && box.x + box.width <= viewport.width && box.y + box.height <= viewport.height;
}

function withoutHash(url: URL): string {
  return `${url.origin}${url.pathname}${url.search}`;
}

export function linkDropReason(link: PageLink, context: LinkContext): LinkDropReason | null {
  let url: URL;
  try {
    url = new URL(link.href);
  } catch (error) {
    if (error instanceof TypeError) return "scheme";
    throw error;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return "scheme";
  if (!context.hosts.some((host) => isInternalHost(url.hostname, host))) return "external";
  if (link.target !== "" && link.target !== "_self") return "new_tab";
  if (url.hash !== "" && withoutHash(url) === withoutHash(new URL(context.pageUrl))) return "fragment";
  const path = url.pathname.toLowerCase();
  if (DOWNLOAD_EXTENSIONS.some((extension) => path.endsWith(extension))) return "download";
  if (matchesDenyPhrase(decodedPath(url), context.denyPhrases) || matchesDenyPhrase(link.text, context.denyPhrases)) return "denied";
  if (link.box.width < MIN_LINK_SIDE_PX || link.box.height < MIN_LINK_SIDE_PX) return "small";
  if (!boxInside(link.box, context.viewport)) return "outside";
  return null;
}

export function keepLink(link: PageLink, context: LinkContext): boolean {
  return linkDropReason(link, context) === null;
}

export function keptLinks(links: readonly PageLink[], context: LinkContext): PageLink[] {
  return links.filter((link) => keepLink(link, context));
}

// A link whose box centre lies in the upper half of the viewport weighs twice.
export function pickLink(kept: readonly PageLink[], random: SeededRandom, viewport: Viewport): PageLink {
  return random.weightedPick(kept, (link) => (link.box.y + link.box.height / 2 < viewport.height / 2 ? 2 : 1));
}

export function clickPoint(box: Box, random: SeededRandom): { x: number; y: number } {
  const x = box.x + CLICK_EDGE_PX + random.float(0, Math.max(0, box.width - 2 * CLICK_EDGE_PX));
  const y = box.y + CLICK_EDGE_PX + random.float(0, Math.max(0, box.height - 2 * CLICK_EDGE_PX));
  return { x, y };
}
