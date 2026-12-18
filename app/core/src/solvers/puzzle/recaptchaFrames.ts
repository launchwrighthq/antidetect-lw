// The reCAPTCHA grid frame of a challenge and the grid read moved to page
// points (captcha puzzle mode spec 2.4): a box in the frame plus the frame's
// box from listFrames gives a box in top-level viewport CSS pixels.

import type { Box, FrameInfo } from "@antidetect/contracts";
import { frameSignal } from "../detect/frameSignals.ts";
import type { Challenge } from "../types.ts";
import type { GridRead } from "./gridRead.ts";

function isGridFrame(info: FrameInfo): boolean {
  const signal = frameSignal(info.url);
  return signal?.kind === "recaptcha-v2" && signal.role === "grid";
}

// The visible bframe with the challenge's site key, else the only visible bframe.
export function gridFrame(frames: readonly FrameInfo[], challenge: Challenge): FrameInfo | undefined {
  const shown = frames.filter((info) => info.visible && info.box !== undefined && isGridFrame(info));
  const sameKey = challenge.siteKey === undefined ? undefined : shown.find((info) => frameSignal(info.url)?.siteKey === challenge.siteKey);
  return sameKey ?? (shown.length === 1 ? shown[0] : undefined);
}

export function inFrame(frame: Box, inner: Box): Box {
  return { x: frame.x + inner.x, y: frame.y + inner.y, width: inner.width, height: inner.height };
}

export function within(box: Box, viewport: Box): boolean {
  return box.x >= viewport.x && box.y >= viewport.y && box.x + box.width <= viewport.x + viewport.width && box.y + box.height <= viewport.y + viewport.height;
}

/** A grid read with its boxes in page points. tiles[n - 1] is tile n. */
export interface PlacedGrid {
  frameId: string;
  read: GridRead;
  table: Box;
  tiles: Box[];
  verify: Box;
  reload: Box | undefined;
}

// missing: no tile table or no Verify button; outside: the table or the button leaves the viewport.
export function placeGrid(frame: FrameInfo, viewport: Box, read: GridRead): PlacedGrid | "missing" | "outside" {
  if (frame.box === undefined || read.table === null || read.verify === null) return "missing";
  const at = (inner: Box): Box => inFrame(frame.box!, inner);
  const table = at(read.table);
  const verify = at(read.verify.box);
  if (!within(table, viewport) || !within(verify, viewport)) return "outside";
  const reload = read.reload === null ? undefined : at(read.reload);
  return { frameId: frame.frameId, read, table, tiles: read.tiles.map((tile) => at(tile.box)), verify, reload };
}
