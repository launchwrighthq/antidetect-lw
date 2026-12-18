// The locator tools that act on a match (browser-client spec 2.4, D4). Each
// one waits for the match, brings it into view with a human wheel, then sends
// a human gesture at its box. focus and blur are the two script actions.

import type { KeyModifier, LocatorActionResult } from "@antidetect/contracts";
import type { EngineController, ToolHandler } from "../engineController.ts";
import { DEFAULT_CHOOSER_TIMEOUT_MS, uploadThroughChooser } from "../fileToolHandlers.ts";
import { optionalModifiers, readButton, readKeyChord, requireHoldDuration } from "../inputArgs.ts";
import { checkUploadPaths } from "../pathCheck.ts";
import { deadlineFrom, pollUntil, type Deadline } from "../polling.ts";
import { compact, optionalInteger, optionalNumber, optionalString, requireString, type ToolArgs } from "../toolArgs.ts";
import { jsonResult, ToolArgumentError } from "../toolResults.ts";
import { actionable, aimPoint, clickAt, readPosition, visibleBox, visiblePart, type BoxPick } from "./locatorGestures.ts";
import {
  describeTarget,
  hasArea,
  inspect,
  readDropTarget,
  readTarget,
  runScript,
  waitForState,
  type ElementState,
  type LocatorTarget,
} from "./locatorState.ts";

function done(state: ElementState) {
  const result: LocatorActionResult = { ok: true, count: state.count };
  return jsonResult(result);
}

interface Call {
  controller: EngineController;
  target: LocatorTarget;
  deadline: Deadline;
}

function begin(controller: EngineController, args: ToolArgs): Call {
  return { controller, target: readTarget(args), deadline: deadlineFrom(args) };
}

// The box itself when it shows and takes the hit at its centre, else its label.
// A custom control hides the input and draws the label: react-aria clips the
// input to a 1 px wrapper, and its unclipped box can lie over the next row.
const boxOrLabel: BoxPick = (state) => {
  if (!state.found) return undefined;
  const shows = state.visible === true && hasArea(state.box);
  if (shows && state.hitSelf !== false) return state.box;
  if (hasArea(state.labelBox)) return state.labelBox;
  return shows ? state.box : undefined;
};

async function pointerTool(controller: EngineController, args: ToolArgs, kind: "click" | "doubleClick" | "move") {
  const position = readPosition(args);
  const button = readButton(args);
  const modifiers = kind === "move" ? undefined : optionalModifiers(args);
  const call = begin(controller, args);
  const { state, box } = await actionable(controller, call.target, call.deadline, position ? visibleBox : boxOrLabel);
  const point = aimPoint(box, position);
  if (kind === "move") await controller.pointAt({ kind, ...point });
  else await controller.pointAt({ kind, ...point, button, ...compact({ modifiers }) });
  return done(state);
}

// The box is in top-level viewport pixels, so a match in a cross-origin frame
// takes the same hold (agent-input-gaps spec 2.6).
async function hold(controller: EngineController, args: ToolArgs) {
  const position = readPosition(args);
  const durationMs = requireHoldDuration(args);
  const call = begin(controller, args);
  const { state, box } = await actionable(controller, call.target, call.deadline, position ? visibleBox : boxOrLabel);
  await controller.pointAt({ kind: "hold", ...aimPoint(box, position), button: "left", durationMs });
  return done(state);
}

// A click that gives the match keyboard focus, unless it holds focus already.
async function focusByClick(call: Call): Promise<ElementState> {
  const { state, box } = await actionable(call.controller, call.target, call.deadline);
  if (!state.focused) await clickAt(call.controller, aimPoint(box));
  return state;
}

// A macOS device selects all with Meta+A, every other device with Control+A.
async function selectAllModifier(controller: EngineController): Promise<KeyModifier> {
  const device = await controller.call("readFingerprint", {});
  return device.navigator.userAgentData.platform === "macOS" ? "Meta" : "Control";
}

function holdsText(state: ElementState): boolean {
  return (typeof state.value === "string" ? state.value : (state.text ?? "")) !== "";
}

// The old value goes with a trusted select-all chord and a Backspace
// (agent-input-gaps spec 2.3).
async function fill(controller: EngineController, args: ToolArgs) {
  const text = requireString(args, "text");
  const call = begin(controller, args);
  const { state, box } = await actionable(controller, call.target, call.deadline);
  const selectAll = holdsText(state) ? await selectAllModifier(controller) : undefined;
  await clickAt(controller, aimPoint(box));
  if (selectAll !== undefined) {
    await controller.keyboard({ kind: "press", key: "a", modifiers: [selectAll] });
    await controller.keyboard({ kind: "press", key: "Backspace" });
  }
  if (text !== "") await controller.keyboard({ kind: "type", text });
  return done(state);
}

async function scriptFocus(controller: EngineController, args: ToolArgs, op: "focus" | "blur") {
  const call = begin(controller, args);
  const state = await waitForState(controller, call.target, call.deadline, "attached", (s) => s.found);
  await runScript(controller, { ...call.target, op });
  return done(state);
}


async function setChecked(controller: EngineController, args: ToolArgs, wanted: boolean) {
  const call = begin(controller, args);
  const attached = await waitForState(controller, call.target, call.deadline, "attached", (s) => s.found);
  if (attached.checked === null) {
    throw new ToolArgumentError(`${describeTarget(call.target)} is not a checkbox, a radio or an aria-checked element`);
  }
  if (attached.checked === wanted) return done(attached);
  const { state, box } = await actionable(controller, call.target, call.deadline, boxOrLabel);
  await clickAt(controller, aimPoint(box));
  const what = `${describeTarget(call.target)} did not become ${wanted ? "checked" : "unchecked"} after the click`;
  await pollUntil(call.deadline, what, async () => ((await inspect(controller, call.target)).checked === wanted ? true : undefined));
  return done(state);
}

function optionIndex(state: ElementState, value?: string, label?: string): number {
  return (state.options ?? []).findIndex((option) => (value !== undefined ? option.value === value : option.label === label));
}

// The select gets script focus, so no popup opens; each arrow key then moves
// the selection with trusted input and change events.
async function selectOption(controller: EngineController, args: ToolArgs) {
  const value = optionalString(args, "value");
  const label = optionalString(args, "label");
  if ((value === undefined) === (label === undefined)) throw new ToolArgumentError("give value or label, not both");
  const call = begin(controller, args);
  const attached = await waitForState(controller, call.target, call.deadline, "attached", (s) => s.found);
  if (attached.options === undefined) {
    throw new ToolArgumentError(
      `${describeTarget(call.target)} is not a <select>; for a combobox or a custom listbox, locator_fill the field, then locator_click the option by role "option" and its name`,
    );
  }
  await waitForState(controller, call.target, call.deadline, `a select with that option`, (s) => s.found && optionIndex(s, value, label) >= 0);
  const { state } = await actionable(controller, call.target, call.deadline);
  const wanted = optionIndex(state, value, label);
  if (state.options?.[wanted]?.disabled) throw new ToolArgumentError(`option ${value ?? label} is disabled`);
  let current = state.selectedIndex ?? -1;
  if (current === wanted) return done(state);
  await runScript(controller, { ...call.target, op: "focus" });
  for (let presses = 0; presses <= (state.options?.length ?? 0); presses += 1) {
    await controller.keyboard({ kind: "press", key: wanted > current ? "ArrowDown" : "ArrowUp" });
    const next = (await inspect(controller, call.target)).selectedIndex ?? -1;
    if (next === wanted) return done(state);
    if (next === current) break;
    current = next;
  }
  throw new Error(`${describeTarget(call.target)}: the arrow keys stopped at option ${current}, not ${wanted}`);
}

async function setInputFiles(controller: EngineController, args: ToolArgs) {
  const paths = await checkUploadPaths(args["paths"]);
  const waitMs = optionalInteger(args, "chooserTimeoutMs") ?? DEFAULT_CHOOSER_TIMEOUT_MS;
  const call = begin(controller, args);
  // A file input is often hidden behind a styled button, so attached is enough.
  const attached = await waitForState(controller, call.target, call.deadline, "attached", (s) => s.found);
  if (boxOrLabel(attached) === undefined) {
    throw new ToolArgumentError(
      `${describeTarget(call.target)} has no visible box and no visible label to click; pass the locator of the visible control that opens the file chooser`,
    );
  }
  const { state, box } = await actionable(controller, call.target, call.deadline, boxOrLabel);
  await uploadThroughChooser(controller, paths, waitMs, describeTarget(call.target), () => clickAt(controller, aimPoint(box)));
  return done(state);
}

async function dragTo(controller: EngineController, args: ToolArgs) {
  const byTarget = args["targetSelector"] !== undefined;
  const deltaX = optionalNumber(args, "deltaX");
  const deltaY = optionalNumber(args, "deltaY");
  const byDelta = deltaX !== undefined || deltaY !== undefined;
  if (byTarget === byDelta) throw new ToolArgumentError("give targetSelector or deltaX and deltaY, not both");
  const extra = compact({ modifiers: optionalModifiers(args) });
  const call = begin(controller, args);
  const { state, box } = await actionable(controller, call.target, call.deadline);
  const from = aimPoint(box);
  let to = { x: from.x + (deltaX ?? 0), y: from.y + (deltaY ?? 0) };
  if (byTarget) {
    const drop = readDropTarget(args, call.target);
    const dropState = await waitForState(controller, drop, call.deadline, "visible", (s) => s.found && s.visible === true && hasArea(s.box));
    to = aimPoint(dropState.box!);
  }
  await controller.pointAt({ kind: "drag", x: from.x, y: from.y, toX: to.x, toY: to.y, button: "left", ...extra });
  return done(state);
}

async function screenshot(controller: EngineController, args: ToolArgs) {
  const call = begin(controller, args);
  const { state, box } = await actionable(controller, call.target, call.deadline);
  const shot = await controller.call("screenshot", { clip: visiblePart(box, state.clip!, call.target) });
  return { content: [{ type: "image" as const, data: shot.dataBase64, mimeType: "image/png" }] };
}

export const locatorActionTools: Readonly<Record<string, ToolHandler>> = {
  locator_click: (controller, args) => pointerTool(controller, args, "click"),
  locator_dblclick: (controller, args) => pointerTool(controller, args, "doubleClick"),
  locator_hover: (controller, args) => pointerTool(controller, args, "move"),
  locator_hold: hold,
  locator_fill: fill,
  locator_type: async (controller, args) => {
    const text = requireString(args, "text");
    const state = await focusByClick(begin(controller, args));
    await controller.keyboard({ kind: "type", text });
    return done(state);
  },
  locator_press: async (controller, args) => {
    const chord = readKeyChord(args);
    const state = await focusByClick(begin(controller, args));
    await controller.keyboard({ kind: "press", ...chord });
    return done(state);
  },
  locator_focus: (controller, args) => scriptFocus(controller, args, "focus"),
  locator_blur: (controller, args) => scriptFocus(controller, args, "blur"),
  locator_check: (controller, args) => setChecked(controller, args, true),
  locator_uncheck: (controller, args) => setChecked(controller, args, false),
  locator_select_option: selectOption,
  locator_set_input_files: setInputFiles,
  locator_drag_to: dragTo,
  locator_screenshot: screenshot,
  locator_scroll_into_view: async (controller, args) => {
    const call = begin(controller, args);
    return done((await actionable(controller, call.target, call.deadline)).state);
  },
};
