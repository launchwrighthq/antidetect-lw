// The human side of a locator action (browser-client spec 2.4, D4): wait until
// the match can take input, bring it into view with a human wheel, and pick
// the point a hand would aim at. The controller plans every path and timing.

import type { Box, Point } from "@antidetect/contracts";
import type { EngineController } from "../engineController.ts";
import type { Deadline } from "../polling.ts";
import { optionalObject, type ToolArgs } from "../toolArgs.ts";
import { ToolArgumentError, ToolError } from "../toolResults.ts";
import {
  describeTarget,
  hasArea,
  intersect,
  waitForState,
  type ElementState,
  type LocatorTarget,
} from "./locatorState.ts";

// A box that lies past the edge after this many wheel turns counts as out of
// reach, such as a match in a scroller the wheel does not move.
const MAX_SCROLL_ROUNDS = 6;

// The share of the box around its centre where a human point may land.
const AIM_SPREAD = 0.3;

export type BoxPick = (state: ElementState) => Box | undefined;

export const visibleBox: BoxPick = (state) => (state.found && state.visible && hasArea(state.box) ? state.box : undefined);

export interface Actionable {
  state: ElementState;
  box: Box;
}

// Waits for a box from pick, then turns the wheel until the box centre lies
// inside the clip, the viewport part where the frame of the match shows.
export async function actionable(
  controller: EngineController,
  target: LocatorTarget,
  deadline: Deadline,
  pick: BoxPick = visibleBox,
): Promise<Actionable> {
  const settle = () => waitForState(controller, target, deadline, "visible", (s) => pick(s) !== undefined);
  let state = await settle();
  for (let round = 0; round < MAX_SCROLL_ROUNDS; round += 1) {
    const box = pick(state)!;
    const delta = scrollDelta(box, state.clip!);
    if (delta === undefined) return { state, box };
    await controller.call("scroll", { deltaX: delta.x, deltaY: delta.y, humanInput: true });
    const before = box;
    state = await settle();
    const after = pick(state)!;
    if (after.x === before.x && after.y === before.y) break;
  }
  throw new ToolError(
    "out_of_viewport",
    `${describeTarget(target)} stays outside the viewport after a human wheel scroll; its box is ${JSON.stringify(pick(state))}`,
  );
}

// undefined when the centre is in view already; else the wheel delta that
// brings the centre to the middle of the clip.
export function scrollDelta(box: Box, clip: Box): Point | undefined {
  const centre = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const insideX = centre.x >= clip.x && centre.x <= clip.x + clip.width;
  const insideY = centre.y >= clip.y && centre.y <= clip.y + clip.height;
  if (insideX && insideY) return undefined;
  return {
    x: insideX ? 0 : Math.round(centre.x - (clip.x + clip.width / 2)),
    y: insideY ? 0 : Math.round(centre.y - (clip.y + clip.height / 2)),
  };
}

// position is CSS pixels from the top-left corner of the box. With none, the
// point lands near the centre, a little off it, as a hand aims.
export function aimPoint(box: Box, position?: Point, random: () => number = Math.random): Point {
  if (position) return { x: box.x + position.x, y: box.y + position.y };
  return {
    x: box.x + box.width * (0.5 + (random() - 0.5) * AIM_SPREAD),
    y: box.y + box.height * (0.5 + (random() - 0.5) * AIM_SPREAD),
  };
}

export function readPosition(args: ToolArgs): Point | undefined {
  const value = optionalObject(args, "position");
  if (value === undefined) return undefined;
  const { x, y } = value;
  if (typeof x !== "number" || typeof y !== "number") throw new ToolArgumentError("position must be { x, y } in CSS pixels");
  return { x, y };
}

// The visible part of the box, for a screenshot clip.
export function visiblePart(box: Box, clip: Box, target: LocatorTarget): Box {
  const part = intersect(box, clip);
  if (!part) throw new ToolError("out_of_viewport", `${describeTarget(target)} has no part inside the viewport`);
  return part;
}

export async function clickAt(controller: EngineController, point: Point): Promise<void> {
  await controller.pointAt({ kind: "click", x: point.x, y: point.y, button: "left" });
}
