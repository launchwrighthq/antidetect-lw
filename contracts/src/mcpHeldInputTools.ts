// Held buttons and keys, inserted text and two-finger touch (agent-input-gaps
// spec 2.8 to 2.10 and 2.14). Each tool replays in the engine as trusted input.

import { HELD_INPUT_RELEASE_MS } from "./engineIpc.ts";
import { buttonProperty, pointProperties, type McpToolDefinition } from "./mcpSchema.ts";

export const INSERT_TEXT_MAX_LENGTH = 10_000;
export const PINCH_SCALE = { min: 0.2, max: 5 } as const;
export const ROTATE_DEGREES_MAX = 360;
export const TOUCH_GESTURE_MS_DEFAULT = 400;

const RELEASE = `The engine releases what it holds when the tab navigates or closes, when the automation connection closes, and after ${HELD_INPUT_RELEASE_MS / 1000} s with no gesture of the window.`;

const optionalPoint = {
  x: { ...pointProperties.x, description: `${pointProperties.x.description} Give x and y together, or neither.` },
  y: { ...pointProperties.y, description: `${pointProperties.y.description} Give x and y together, or neither.` },
} as const;

const heldKeyProperty = {
  key: { type: "string", minLength: 1, description: "One key name such as Shift, Control, ArrowDown or Enter, or one character. No chord." },
} as const;

const touchDurationProperty = {
  durationMs: {
    type: "number",
    minimum: 1,
    description: `How long the fingers move, in milliseconds. Default ${TOUCH_GESTURE_MS_DEFAULT}.`,
  },
} as const;

const TOUCH_LIMITS = "Every finger point must lie inside the viewport, or the call fails with out_of_viewport. A profile with no touch screen fails with touch_unavailable.";

export const heldInputTools: readonly McpToolDefinition[] = [
  {
    name: "mouse_down",
    description: `Press the mouse button and keep it held across calls. With x and y, the mouse first moves there on a human path. Until mouse_up, mouse_move and the other pointer tools carry the held button. A button that is held already fails with button_held. ${RELEASE} On a touch profile it puts one finger down. A point outside the viewport fails with out_of_viewport.`,
    inputSchema: {
      type: "object",
      properties: { ...optionalPoint, ...buttonProperty },
      additionalProperties: false,
    },
  },
  {
    name: "mouse_up",
    description: "Release a held mouse button. With x and y, the mouse first moves there on a human path with the button held. A button that is not held fails with button_not_held. On a touch profile it lifts the finger. A point outside the viewport fails with out_of_viewport.",
    inputSchema: {
      type: "object",
      properties: { ...optionalPoint, ...buttonProperty },
      additionalProperties: false,
    },
  },
  {
    name: "keyboard_down",
    description: `Press one key in the element that holds focus now and keep it held across calls. A held modifier key, such as Shift, applies to every later pointer and key gesture of the window. A key that is held already fails with key_held. ${RELEASE}`,
    inputSchema: { type: "object", properties: { ...heldKeyProperty }, required: ["key"], additionalProperties: false },
  },
  {
    name: "keyboard_up",
    description: "Release a key that keyboard_down holds. A key that is not held fails with key_not_held.",
    inputSchema: { type: "object", properties: { ...heldKeyProperty }, required: ["key"], additionalProperties: false },
  },
  {
    name: "keyboard_insert_text",
    description: "Commit text to the focused editable element as one IME text, with no key events. The page reads beforeinput and input with inputType insertText. A text that names a key, such as Tab, goes in as the word. No focused editable element fails with text_input_unavailable.",
    inputSchema: {
      type: "object",
      properties: {
        text: { type: "string", minLength: 1, maxLength: INSERT_TEXT_MAX_LENGTH, description: `The text to insert, 1 to ${INSERT_TEXT_MAX_LENGTH} characters.` },
      },
      required: ["text"],
      additionalProperties: false,
    },
  },
  {
    name: "touch_pinch",
    description: `Pinch with two fingers on a touch profile. The fingers land on a line through (x, y) and move along it until the page zoom changes by scale: 2 doubles visualViewport.scale. A scale under 1 pinches in, and a scale over 1 spreads out. A phone fits a zoom of about 3 in one pinch; a pinch that leaves the viewport fails with out_of_viewport. ${TOUCH_LIMITS}`,
    inputSchema: {
      type: "object",
      properties: {
        ...pointProperties,
        scale: {
          type: "number",
          minimum: PINCH_SCALE.min,
          maximum: PINCH_SCALE.max,
          description: `The page zoom after the pinch over the zoom before it, ${PINCH_SCALE.min} to ${PINCH_SCALE.max}.`,
        },
        ...touchDurationProperty,
      },
      required: ["x", "y", "scale"],
      additionalProperties: false,
    },
  },
  {
    name: "touch_rotate",
    description: `Turn two fingers around (x, y) on a touch profile. The fingers land 50 to 80 screen pixels from the point on opposite sides and turn by degrees, clockwise for a positive value. ${TOUCH_LIMITS}`,
    inputSchema: {
      type: "object",
      properties: {
        ...pointProperties,
        degrees: {
          type: "number",
          minimum: -ROTATE_DEGREES_MAX,
          maximum: ROTATE_DEGREES_MAX,
          description: `The turn in degrees, -${ROTATE_DEGREES_MAX} to ${ROTATE_DEGREES_MAX}. Positive turns clockwise.`,
        },
        ...touchDurationProperty,
      },
      required: ["x", "y", "degrees"],
      additionalProperties: false,
    },
  },
];
