// listFrames for the page model: the main frame first, then each child in
// document order. A child is visible when its box is non-empty and meets the
// viewport.

import type { Box, FrameInfo, ListFramesResult, LoadPhase } from "@antidetect/contracts";
import { emptyBox, frameBox, type PageModel } from "./pageModel.ts";

function originOf(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return "null";
  }
}

export function intersect(a: Box, b: Box): Box {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.width, b.x + b.width);
  const bottom = Math.min(a.y + a.height, b.y + b.height);
  return { x, y, width: Math.max(right - x, 0), height: Math.max(bottom - y, 0) };
}

export function viewportOf(page: PageModel): Box {
  return { x: 0, y: 0, width: page.viewport.width, height: page.viewport.height };
}

export function listFrames(page: PageModel, mainPhase: LoadPhase): ListFramesResult {
  const viewport = viewportOf(page);
  const main: FrameInfo = {
    frameId: page.frameId,
    url: page.url,
    name: "",
    origin: originOf(page.url),
    isOOPIF: false,
    box: viewport,
    visible: true,
    loadState: mainPhase,
  };
  const children = page.frames.map((frame): FrameInfo => {
    const box = frameBox(page, frame);
    const info: FrameInfo = {
      frameId: frame.frameId,
      parentFrameId: frame.parentFrameId,
      url: frame.url,
      name: frame.name,
      origin: originOf(frame.url),
      isOOPIF: frame.isOOPIF,
      visible: box !== undefined && !emptyBox(intersect(box, viewport)),
      loadState: frame.loadState,
    };
    if (box !== undefined) info.box = box;
    return info;
  });
  return { frames: [main, ...children] };
}
