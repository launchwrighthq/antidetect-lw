// The viewport region a screenshot covers: the box of a ref, or the viewport
// cut to a frame box and to a clip. A region with no area fails with
// out_of_viewport, as on the real engine.

import type { Box, ScreenshotParams } from "@antidetect/contracts";
import { EngineRpcError } from "./errors.ts";
import { intersect, viewportOf } from "./frameList.ts";
import { documentOffset, emptyBox, findDocument, frameBox, locateElement, shiftBox, type ChildFrame, type PageModel } from "./pageModel.ts";

function refRegion(page: PageModel, ref: string): Box {
  const located = locateElement(page, ref);
  if (!located) throw new EngineRpcError("no_such_ref", `no element ${ref}`);
  const offset = documentOffset(page, located.doc) ?? { x: 0, y: 0 };
  return shiftBox(located.element.box, offset);
}

export function screenshotRegion(page: PageModel, params: ScreenshotParams): Box {
  if (params.ref !== undefined) {
    if (params.clip !== undefined || params.frameId !== undefined) {
      throw new EngineRpcError("invalid_argument", "a screenshot by ref takes neither clip nor frameId");
    }
    return refRegion(page, params.ref);
  }
  let region = viewportOf(page);
  if (params.frameId !== undefined) {
    const doc = findDocument(page, params.frameId);
    if (!doc) throw new EngineRpcError("no_such_frame", `no frame ${params.frameId} in the tab`);
    if (doc !== page) {
      const box = frameBox(page, doc as ChildFrame);
      if (box === undefined) throw new EngineRpcError("out_of_viewport", `frame ${params.frameId} has no layout box`);
      region = intersect(region, box);
    }
  }
  if (params.clip !== undefined) region = intersect(region, params.clip);
  if (emptyBox(region)) throw new EngineRpcError("out_of_viewport", "the screenshot region lies outside the viewport");
  return region;
}
