// Resolve a locator and read the state of its match (browser-client spec 2.4,
// D4). The selector script runs in the isolated world of the target frame;
// its boxes are frame viewport pixels, and this file moves them into top-level
// viewport CSS pixels with the frame box from listFrames.

import type { Box, FrameInfo } from "@antidetect/contracts";
import type { EngineController } from "../engineController.ts";
import type { Deadline } from "../polling.ts";
import { pollUntil } from "../polling.ts";
import { optionalString, requireString, type ToolArgs } from "../toolArgs.ts";
import { ToolArgumentError, ToolError } from "../toolResults.ts";
import { SELECTOR_SCRIPT } from "./selectorScript.ts";

export interface LocatorTarget {
  selector: string;
  frameId?: string;
  nth: number;
  hasText?: string;
  has?: string;
}

export interface SelectOption {
  value: string;
  label: string;
  disabled: boolean;
}

// Boxes are top-level viewport CSS pixels. clip is the part of the viewport
// where the frame of the match shows: the viewport itself for the main frame.
export interface ElementState {
  count: number;
  found: boolean;
  box?: Box;
  visible?: boolean;
  checked?: boolean | null;
  focused?: boolean;
  value?: string | null;
  text?: string;
  innerText?: string;
  labelBox?: Box;
  // False when the hit test at the centre of box finds another element, such
  // as an input clipped to nothing inside its label. Absent off the viewport.
  hitSelf?: boolean;
  options?: SelectOption[];
  selectedIndex?: number;
  attribute?: string | null;
  clip?: Box;
}

export type LocatorOp = "inspect" | "focus" | "blur" | "evaluate";

interface ScriptRequest extends LocatorTarget {
  op: LocatorOp;
  attribute?: string;
  arg?: unknown;
}

export function readTarget(args: ToolArgs): LocatorTarget {
  return {
    selector: readSelector(args, "selector"),
    nth: readNth(args, "nth"),
    frameId: optionalString(args, "frameId"),
    hasText: optionalString(args, "hasText"),
    has: optionalString(args, "has"),
  };
}

// The drop target of locator_drag_to. Its frame defaults to the source frame.
export function readDropTarget(args: ToolArgs, source: LocatorTarget): LocatorTarget {
  return {
    selector: readSelector(args, "targetSelector"),
    nth: readNth(args, "targetNth"),
    frameId: optionalString(args, "targetFrameId") ?? source.frameId,
    hasText: optionalString(args, "targetHasText"),
  };
}

function readSelector(args: ToolArgs, key: string): string {
  const selector = requireString(args, key);
  if (selector === "") throw new ToolArgumentError(`${key} must not be empty`);
  return selector;
}

function readNth(args: ToolArgs, key: string): number {
  const nth = args[key] ?? 0;
  if (typeof nth !== "number" || !Number.isInteger(nth)) throw new ToolArgumentError(`${key} must be an integer`);
  return nth;
}

export function describeTarget(target: LocatorTarget): string {
  const frame = target.frameId === undefined ? "" : ` in frame ${target.frameId}`;
  return `${target.selector} (match ${target.nth})${frame}`;
}

// Run one op of the selector script. A Promise from a caller function
// resolves in the engine before the result returns.
export async function runScript(
  controller: EngineController,
  request: ScriptRequest,
  userScript?: string,
): Promise<Record<string, unknown>> {
  const fn = userScript === undefined ? "undefined" : `(${userScript})`;
  const script = `(${SELECTOR_SCRIPT})(${JSON.stringify(request)}, ${fn})`;
  const params = request.frameId === undefined
    ? { script, world: "isolated" as const }
    : { script, world: "isolated" as const, frameId: request.frameId };
  const result = await controller.call("evaluate", params);
  if (!result.ok) throw new LocatorScriptError(result.error ?? "no error text");
  const json = result.json as Record<string, unknown> | null;
  if (json === null || typeof json !== "object") throw new Error(`the locator script returned ${JSON.stringify(json)}`);
  if (typeof json["selectorError"] === "string") {
    throw new ToolArgumentError(`invalid selector ${request.selector}: ${json["selectorError"]}`);
  }
  return json;
}

// A failed evaluate of the locator script: a page fault, or the error of a
// caller function in locator_evaluate.
export class LocatorScriptError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LocatorScriptError";
  }
}

export async function inspect(controller: EngineController, target: LocatorTarget, attribute?: string): Promise<ElementState> {
  const request: ScriptRequest = attribute === undefined ? { ...target, op: "inspect" } : { ...target, op: "inspect", attribute };
  const raw = (await runScript(controller, request)) as unknown as ElementState & { viewport?: { width: number; height: number } };
  if (!raw.found) return { count: raw.count, found: false };
  const placement = await framePlacement(controller, target.frameId, raw.viewport);
  const state: ElementState = { ...raw, clip: placement.clip };
  delete (state as { viewport?: unknown }).viewport;
  if (raw.box) state.box = shift(raw.box, placement.origin);
  if (raw.labelBox) state.labelBox = shift(raw.labelBox, placement.origin);
  if (!placement.visible) state.visible = false;
  return state;
}

interface FramePlacement {
  origin: { x: number; y: number };
  clip: Box;
  visible: boolean;
}

async function framePlacement(
  controller: EngineController,
  frameId: string | undefined,
  frameViewport: { width: number; height: number } | undefined,
): Promise<FramePlacement> {
  if (frameId === undefined) {
    const size = frameViewport ?? (await topViewport(controller));
    return { origin: { x: 0, y: 0 }, clip: { x: 0, y: 0, ...size }, visible: true };
  }
  const { frames } = await controller.call("listFrames", {});
  const frame: FrameInfo | undefined = frames.find((entry) => entry.frameId === frameId);
  if (!frame) throw new ToolError("no_such_frame", `no frame ${frameId}; list_frames names the frames of the page`);
  if (!frame.box) return { origin: { x: 0, y: 0 }, clip: { x: 0, y: 0, width: 0, height: 0 }, visible: false };
  const viewport = await topViewport(controller);
  const clip = intersect(frame.box, { x: 0, y: 0, ...viewport }) ?? { x: frame.box.x, y: frame.box.y, width: 0, height: 0 };
  return { origin: { x: frame.box.x, y: frame.box.y }, clip, visible: frame.visible };
}

export async function topViewport(controller: EngineController): Promise<{ width: number; height: number }> {
  const result = await controller.call("evaluate", { script: "[innerWidth, innerHeight]", world: "isolated" });
  const size = result.ok && Array.isArray(result.json) ? (result.json as unknown[]) : [];
  const [width, height] = size;
  if (typeof width !== "number" || typeof height !== "number") {
    throw new Error(`cannot read the viewport size: ${result.ok ? JSON.stringify(result.json) : result.error}`);
  }
  return { width, height };
}

export function shift(box: Box, origin: { x: number; y: number }): Box {
  return { x: box.x + origin.x, y: box.y + origin.y, width: box.width, height: box.height };
}

export function intersect(a: Box, b: Box): Box | undefined {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.width, b.x + b.width);
  const bottom = Math.min(a.y + a.height, b.y + b.height);
  return right > x && bottom > y ? { x, y, width: right - x, height: bottom - y } : undefined;
}

export function hasArea(box: Box | undefined): box is Box {
  return box !== undefined && box.width > 0 && box.height > 0;
}

// Poll the match until accept answers true. what names the state in the
// timeout message.
export function waitForState(
  controller: EngineController,
  target: LocatorTarget,
  deadline: Deadline,
  what: string,
  accept: (state: ElementState) => boolean,
): Promise<ElementState> {
  return pollUntil(deadline, `${describeTarget(target)} did not become ${what}`, async () => {
    const state = await inspect(controller, target);
    return accept(state) ? state : undefined;
  });
}
