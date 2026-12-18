// The MCP tool definition shape and the property schemas that several tool
// files share.

export interface JsonSchemaObject {
  type: "object";
  properties: Record<string, unknown>;
  required?: string[];
  additionalProperties: boolean;
}

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: JsonSchemaObject;
}

export const refProperty = {
  ref: { type: "string", description: "A stable element reference from a prior snapshot." },
} as const;

export const pathsProperty = {
  paths: {
    type: "array",
    items: { type: "string" },
    minItems: 1,
    description: "Absolute paths of regular files on the core's host, the machine that runs the antidetect core. The browser opens each file from disk.",
  },
} as const;

export const pointProperties = {
  x: { type: "number", description: "Horizontal viewport position in CSS pixels, from the left edge." },
  y: { type: "number", description: "Vertical viewport position in CSS pixels, from the top edge." },
} as const;

export const buttonProperty = {
  button: {
    type: "string",
    enum: ["left", "right", "middle"],
    description: "The mouse button. Default left.",
  },
} as const;

// The modifier key names a pointer or key tool holds (agent-input-gaps spec 2.2, 2.3).
export const KEY_MODIFIERS = ["Control", "Alt", "Meta", "Shift"] as const;

export const modifiersProperty = {
  modifiers: {
    type: "array",
    items: { type: "string", enum: KEY_MODIFIERS },
    uniqueItems: true,
    description:
      "Modifier keys held down around the press, pressed in list order and released in reverse order. Each name once. A repeated or unknown name fails with invalid_argument. A touch profile refuses a non-empty list with invalid_argument.",
  },
} as const;

// The key of a key tool, a key name or a chord such as Control+a (spec 2.3).
export const keyChordProperties = {
  key: {
    type: "string",
    description:
      "A key name such as Enter, Tab or ArrowDown, one character, or a chord: modifier names and one key joined by +, such as Control+a or Shift+Tab. The tool splits a chord only when every part before the last one is a modifier name, so + and a+b stay one key.",
  },
  modifiers: {
    ...modifiersProperty.modifiers,
    description:
      "Modifier keys held down around the key, pressed in list order and released in reverse order. Each name once. A repeated or unknown name, or a list together with a chord in key, fails with invalid_argument.",
  },
} as const;

// The most waypoints a mouse_drag takes (agent-input-gaps spec 2.7).
export const MAX_DRAG_WAYPOINTS = 20;

// A press-and-hold has no upper bound (agent-input-gaps spec A2).
export const holdDurationProperty = {
  durationMs: {
    type: "number",
    minimum: 1,
    description:
      "How long to hold the button down, in milliseconds: 1 or more, with no upper limit. The call returns when the hold ends. A value under 1 fails with invalid_argument.",
  },
} as const;

export const frameIdProperty = {
  frameId: {
    type: "string",
    description: "A frame id from list_frames, such as f12. Omit it for the main frame. An unknown or detached frame fails with no_such_frame.",
  },
} as const;

export const boxSchema = {
  type: "object",
  properties: {
    x: { type: "number" },
    y: { type: "number" },
    width: { type: "number", exclusiveMinimum: 0 },
    height: { type: "number", exclusiveMinimum: 0 },
  },
  required: ["x", "y", "width", "height"],
  additionalProperties: false,
  description: "A rectangle in CSS pixels of the top-level page viewport, the space of a snapshot box.",
} as const;

export function timeoutProperty(defaultMs: number, what: string) {
  return {
    timeoutMs: {
      type: "integer",
      minimum: 0,
      description: `How long to wait for ${what}, in milliseconds. Default ${defaultMs}. A wait that runs out fails with timeout (HTTP 408).`,
    },
  } as const;
}

export const sinceProperties = {
  since: {
    type: "integer",
    minimum: 0,
    description: "Return only entries with a seq above this value. Pass the cursor of the previous call. Omit it for every entry the ring holds.",
  },
  limit: { type: "integer", minimum: 1, maximum: 2000, description: "Return at most this many entries. Default 500." },
} as const;

// Every tool takes an optional profile (agent-control spec 2.10). With none,
// the call goes to the focused session.
export const profileProperty = {
  profile: {
    type: "string",
    description: "A launched profile id or exact name. Omit it to drive the focused profile.",
  },
} as const;
