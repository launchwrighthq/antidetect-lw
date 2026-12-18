// The two fixed isolated-world reads of the browsing robot (spec 2.5, D3) and
// the parsers of their results. The robot runs no other script text: the tool
// wrapper of robotTools.ts refuses any evaluate script outside ROBOT_SCRIPTS.

import type { Box } from "@antidetect/contracts";

export interface Viewport {
  width: number;
  height: number;
}

export interface PageLink {
  href: string;
  text: string;
  target: string;
  box: Box;
}

export interface LinkRead {
  url: string;
  viewport: Viewport;
  links: PageLink[];
}

export interface PageRead {
  url: string;
  title: string;
  viewport: Viewport;
  passwordInput: boolean;
  textBlocks: Box[];
}

// Each anchor with a box inside the viewport, in viewport CSS pixels.
export const LINK_READ_SCRIPT = `(() => {
  const vw = window.innerWidth, vh = window.innerHeight, links = [];
  for (const a of document.querySelectorAll("a[href]")) {
    const r = a.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0 || r.bottom <= 0 || r.right <= 0 || r.top >= vh || r.left >= vw) continue;
    const s = getComputedStyle(a);
    if (s.visibility === "hidden" || s.display === "none" || Number(s.opacity) === 0) continue;
    const text = (a.innerText || a.getAttribute("aria-label") || "").replace(/\\s+/g, " ").trim().slice(0, 200);
    links.push({ href: a.href, text, target: a.target || "", box: { x: r.x, y: r.y, width: r.width, height: r.height } });
    if (links.length >= 400) break;
  }
  return { url: location.href, viewport: { width: vw, height: vh }, links };
})()`;

// A visible password input, the title, the viewport and the text blocks that
// a rest mouse_move may aim at.
export const PAGE_READ_SCRIPT = `(() => {
  const vw = window.innerWidth, vh = window.innerHeight;
  const shown = (el) => {
    const r = el.getBoundingClientRect(), s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none";
  };
  const passwordInput = [...document.querySelectorAll('input[type="password"]')].some(shown);
  const textBlocks = [];
  for (const el of document.querySelectorAll("p, h1, h2, h3, li, article")) {
    const r = el.getBoundingClientRect();
    if (r.width < 40 || r.height < 12 || r.top < 0 || r.left < 0 || r.bottom > vh || r.right > vw) continue;
    textBlocks.push({ x: r.x, y: r.y, width: r.width, height: r.height });
    if (textBlocks.length >= 30) break;
  }
  return { url: location.href, title: document.title, viewport: { width: vw, height: vh }, passwordInput, textBlocks };
})()`;

export const ROBOT_SCRIPTS: readonly string[] = [LINK_READ_SCRIPT, PAGE_READ_SCRIPT];

export class RobotReadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RobotReadError";
  }
}

function record(value: unknown, what: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new RobotReadError(`${what} is not an object`);
  return value as Record<string, unknown>;
}

function finite(value: unknown, what: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new RobotReadError(`${what} is not a number`);
  return value;
}

function text(value: unknown, what: string): string {
  if (typeof value !== "string") throw new RobotReadError(`${what} is not a string`);
  return value;
}

function parseBox(value: unknown, what: string): Box {
  const box = record(value, what);
  return { x: finite(box.x, `${what}.x`), y: finite(box.y, `${what}.y`), width: finite(box.width, `${what}.width`), height: finite(box.height, `${what}.height`) };
}

function parseViewport(value: unknown): Viewport {
  const viewport = record(value, "viewport");
  return { width: finite(viewport.width, "viewport.width"), height: finite(viewport.height, "viewport.height") };
}

function list(value: unknown, what: string): unknown[] {
  if (!Array.isArray(value)) throw new RobotReadError(`${what} is not an array`);
  return value;
}

export function parseLinkRead(json: unknown): LinkRead {
  const read = record(json, "link read");
  const links = list(read.links, "links").map((entry, index) => {
    const link = record(entry, `links[${index}]`);
    return {
      href: text(link.href, `links[${index}].href`),
      text: text(link.text, `links[${index}].text`),
      target: text(link.target, `links[${index}].target`),
      box: parseBox(link.box, `links[${index}].box`),
    };
  });
  return { url: text(read.url, "url"), viewport: parseViewport(read.viewport), links };
}

export function parsePageRead(json: unknown): PageRead {
  const read = record(json, "page read");
  if (typeof read.passwordInput !== "boolean") throw new RobotReadError("passwordInput is not a boolean");
  return {
    url: text(read.url, "url"),
    title: text(read.title, "title"),
    viewport: parseViewport(read.viewport),
    passwordInput: read.passwordInput,
    textBlocks: list(read.textBlocks, "textBlocks").map((box, index) => parseBox(box, `textBlocks[${index}]`)),
  };
}
