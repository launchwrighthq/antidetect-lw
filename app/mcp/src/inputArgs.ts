// Readers for the input tool arguments of agent-input-gaps spec 2.2 to 2.7:
// modifier lists, key chords, hold durations and drag waypoints. A wrong value
// throws a ToolArgumentError, which reads as invalid_argument.

import { KEY_MODIFIERS, MAX_DRAG_WAYPOINTS, type KeyModifier, type Point, type PointerButton } from "@antidetect/contracts";
import { optionalEnum, requireNumber, requireString, type ToolArgs } from "./toolArgs.ts";
import { ToolArgumentError } from "./toolResults.ts";

export interface KeyChord {
  key: string;
  modifiers?: KeyModifier[];
}

const POINTER_BUTTONS: readonly PointerButton[] = ["left", "right", "middle"];

// The button of a pointer tool, default left.
export function readButton(args: ToolArgs): PointerButton {
  return optionalEnum(args, "button", POINTER_BUTTONS) ?? "left";
}

function isModifier(name: string): name is KeyModifier {
  return (KEY_MODIFIERS as readonly string[]).includes(name);
}

// An empty list reads as undefined, so the gesture carries no modifier.
export function optionalModifiers(args: ToolArgs): KeyModifier[] | undefined {
  const value = args["modifiers"];
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) throw new ToolArgumentError(`modifiers must be an array of ${KEY_MODIFIERS.join(", ")}`);
  for (const name of value) {
    if (typeof name !== "string" || !isModifier(name)) {
      throw new ToolArgumentError(`modifiers must hold only ${KEY_MODIFIERS.join(", ")}; got ${JSON.stringify(name)}`);
    }
  }
  if (new Set(value).size !== value.length) throw new ToolArgumentError(`modifiers must name each key once; got ${JSON.stringify(value)}`);
  return value.length === 0 ? undefined : (value as KeyModifier[]);
}

// "Control+a" splits into the key a and the modifier Control. A string splits
// only when every part before the last one is a modifier name, so "+" and
// "a+b" stay one key.
export function splitChord(key: string): KeyChord {
  const parts = key.split("+");
  const last = parts.at(-1)!;
  const leading = parts.slice(0, -1);
  if (leading.length === 0 || last === "" || !leading.every(isModifier)) return { key };
  if (new Set(leading).size !== leading.length) throw new ToolArgumentError(`key ${key} names a modifier twice`);
  return { key: last, modifiers: leading };
}

// The key and modifiers of a key tool. A chord and a list together fail.
export function readKeyChord(args: ToolArgs): KeyChord {
  const raw = requireString(args, "key");
  const listed = optionalModifiers(args);
  const chord = splitChord(raw);
  if (chord.modifiers !== undefined && listed !== undefined) {
    throw new ToolArgumentError(`give the modifiers in key (${raw}) or in modifiers, not both`);
  }
  return listed === undefined ? chord : { key: chord.key, modifiers: listed };
}

// Any duration of 1 ms or more, with no upper limit and no clamp (amendment A2).
export function requireHoldDuration(args: ToolArgs): number {
  const durationMs = requireNumber(args, "durationMs");
  if (!Number.isFinite(durationMs) || durationMs < 1) {
    throw new ToolArgumentError(`durationMs must be a number of 1 or more; got ${durationMs}`);
  }
  return durationMs;
}

// The engine host checks each waypoint against the viewport.
export function optionalWaypoints(args: ToolArgs): Point[] | undefined {
  const value = args["via"];
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) throw new ToolArgumentError("via must be an array of { x, y } points");
  if (value.length > MAX_DRAG_WAYPOINTS) {
    throw new ToolArgumentError(`via takes at most ${MAX_DRAG_WAYPOINTS} waypoints; got ${value.length}`);
  }
  return value.map((point: unknown, index) => {
    const { x, y } = (point ?? {}) as { x?: unknown; y?: unknown };
    if (typeof point !== "object" || typeof x !== "number" || typeof y !== "number") {
      throw new ToolArgumentError(`via[${index}] must be { x, y } in CSS pixels`);
    }
    return { x, y };
  });
}
