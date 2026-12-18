// The held button and key, inserted text and two-finger touch tools
// (agent-input-gaps spec 2.8 to 2.10 and 2.14). Each reads its arguments and
// sends one controller action. The engine host plans the path, and the engine
// keeps the held buttons and keys.

import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { INSERT_TEXT_MAX_LENGTH, PINCH_SCALE, ROTATE_DEGREES_MAX, TOUCH_GESTURE_MS_DEFAULT } from "@antidetect/contracts";
import type { EngineController, ToolHandler } from "./engineController.ts";
import { readButton } from "./inputArgs.ts";
import { optionalNumber, requireNumber, requireString, type ToolArgs } from "./toolArgs.ts";
import { jsonResult, ToolArgumentError } from "./toolResults.ts";

const OK_RESULT = { ok: true } as const;

// x and y together, or neither.
function optionalPoint(args: ToolArgs): { x: number; y: number } | Record<string, never> {
  const x = optionalNumber(args, "x");
  const y = optionalNumber(args, "y");
  if (x === undefined && y === undefined) return {};
  if (x === undefined || y === undefined) throw new ToolArgumentError(`give x and y together, or neither; got x=${x} y=${y}`);
  return { x, y };
}

function requireInRange(args: ToolArgs, key: string, min: number, max: number): number {
  const value = requireNumber(args, key);
  if (!Number.isFinite(value) || value < min || value > max) throw new ToolArgumentError(`${key} must be ${min} to ${max}; got ${value}`);
  return value;
}

function heldKey(args: ToolArgs): string {
  const key = requireString(args, "key");
  if (key === "") throw new ToolArgumentError("key must name one key");
  return key;
}

function insertedText(args: ToolArgs): string {
  const text = requireString(args, "text");
  if (text.length === 0 || text.length > INSERT_TEXT_MAX_LENGTH) {
    throw new ToolArgumentError(`text must hold 1 to ${INSERT_TEXT_MAX_LENGTH} characters; got ${text.length}`);
  }
  return text;
}

function touchDuration(args: ToolArgs): number {
  const durationMs = optionalNumber(args, "durationMs") ?? TOUCH_GESTURE_MS_DEFAULT;
  if (!Number.isFinite(durationMs) || durationMs < 1) throw new ToolArgumentError(`durationMs must be a number of 1 or more; got ${durationMs}`);
  return durationMs;
}

async function heldButton(controller: EngineController, args: ToolArgs, kind: "down" | "up"): Promise<CallToolResult> {
  await controller.pointAt({ kind, button: readButton(args), ...optionalPoint(args) });
  return jsonResult(OK_RESULT);
}

async function heldKeyTool(controller: EngineController, args: ToolArgs, kind: "down" | "up"): Promise<CallToolResult> {
  await controller.keyboard({ kind, key: heldKey(args) });
  return jsonResult(OK_RESULT);
}

export const heldInputToolHandlers: Readonly<Record<string, ToolHandler>> = {
  mouse_down: (controller, args) => heldButton(controller, args, "down"),
  mouse_up: (controller, args) => heldButton(controller, args, "up"),
  keyboard_down: (controller, args) => heldKeyTool(controller, args, "down"),
  keyboard_up: (controller, args) => heldKeyTool(controller, args, "up"),
  keyboard_insert_text: async (controller, args) => {
    await controller.keyboard({ kind: "insertText", text: insertedText(args) });
    return jsonResult(OK_RESULT);
  },
  touch_pinch: async (controller, args) => {
    const x = requireNumber(args, "x");
    const y = requireNumber(args, "y");
    const scale = requireInRange(args, "scale", PINCH_SCALE.min, PINCH_SCALE.max);
    await controller.pointAt({ kind: "pinch", x, y, scale, durationMs: touchDuration(args) });
    return jsonResult(OK_RESULT);
  },
  touch_rotate: async (controller, args) => {
    const x = requireNumber(args, "x");
    const y = requireNumber(args, "y");
    const degrees = requireInRange(args, "degrees", -ROTATE_DEGREES_MAX, ROTATE_DEGREES_MAX);
    await controller.pointAt({ kind: "rotate", x, y, degrees, durationMs: touchDuration(args) });
    return jsonResult(OK_RESULT);
  },
};
