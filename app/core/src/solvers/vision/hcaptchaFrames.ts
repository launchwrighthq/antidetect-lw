// The hCaptcha frames of one challenge and the shot-to-page point map
// (vision captcha solver spec 2.4). The engine's frame screenshot holds only
// the part of the frame box inside the viewport, at pixels_per_css bitmap
// pixels per CSS pixel (screenshot_method.cc).

import type { Box, FrameInfo } from "@antidetect/contracts";
import type { Point } from "../solve/humanSteps.ts";

// true when the widget's owner frame holds a filled response field; hCaptcha's
// recaptchacompat mode also writes g-recaptcha-response.
export const HCAPTCHA_FILLED_SCRIPT = `Array.from(document.querySelectorAll('textarea[name="h-captcha-response"], textarea[name="g-recaptcha-response"]')).some((field) => field.value !== "")`;

interface HcaptchaFrame {
  frame: string | undefined;
  id: string | undefined;
}

function hcaptchaFrame(info: FrameInfo): HcaptchaFrame | undefined {
  const url = URL.parse(info.url);
  if (url === null || !(url.hostname === "hcaptcha.com" || url.hostname.endsWith(".hcaptcha.com"))) return undefined;
  const fragment = new URLSearchParams(url.hash.replace(/^#/, ""));
  return { frame: fragment.get("frame") ?? undefined, id: fragment.get("id") ?? undefined };
}

// The visible challenge frame of the widget: the one with the widget's id
// fragment, else the only visible hCaptcha challenge frame.
export function challengeFrame(frames: readonly FrameInfo[], widgetFrameId: string | undefined): FrameInfo | undefined {
  const shown = frames.filter((info) => info.visible && info.box !== undefined && hcaptchaFrame(info)?.frame === "challenge");
  const widget = frames.find((info) => info.frameId === widgetFrameId);
  const widgetId = widget === undefined ? undefined : hcaptchaFrame(widget)?.id;
  const sameId = widgetId === undefined ? undefined : shown.find((info) => hcaptchaFrame(info)?.id === widgetId);
  return sameId ?? (shown.length === 1 ? shown[0] : undefined);
}

export function viewportOf(frames: readonly FrameInfo[]): Box | undefined {
  return frames.find((info) => info.parentFrameId === undefined)?.box;
}

// The CSS box of the frame inside the viewport, or undefined when none shows.
export function visibleBox(frameBox: Box, viewport: Box): Box | undefined {
  const x = Math.max(frameBox.x, viewport.x);
  const y = Math.max(frameBox.y, viewport.y);
  const right = Math.min(frameBox.x + frameBox.width, viewport.x + viewport.width);
  const bottom = Math.min(frameBox.y + frameBox.height, viewport.y + viewport.height);
  return right > x && bottom > y ? { x, y, width: right - x, height: bottom - y } : undefined;
}

/** The visible CSS box of a frame shot and its image pixels per CSS pixel. */
export interface ShotMap {
  box: Box;
  scaleX: number;
  scaleY: number;
}

export function shotMap(box: Box, imageWidth: number, imageHeight: number): ShotMap {
  return { box, scaleX: imageWidth / box.width, scaleY: imageHeight / box.height };
}

export function toPage(map: ShotMap, image: Point): Point {
  return { x: map.box.x + image.x / map.scaleX, y: map.box.y + image.y / map.scaleY };
}

export function insideBox(point: Point, width: number, height: number): boolean {
  return point.x >= 0 && point.y >= 0 && point.x <= width && point.y <= height;
}
