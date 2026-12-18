// The locator tools (browser-client spec 2.4, D4). Each resolves a selector in
// an isolated world of the page or of one frame, then acts with a human
// gesture at the element box. They compose existing engine methods.

import {
  buttonProperty,
  frameIdProperty,
  holdDurationProperty,
  keyChordProperties,
  modifiersProperty,
  pathsProperty,
  timeoutProperty,
  type McpToolDefinition,
} from "./mcpSchema.ts";

export const LOCATOR_TIMEOUT_MS_DEFAULT = 30000;

const SELECTOR_RULE = [
  "CSS by default; a css= prefix is optional.",
  'text=Sign in matches an element by its visible text: case-insensitive substring, whitespace collapsed. text="Sign in" in double quotes matches the whole text exactly.',
  'role=button[name="Next"] matches an ARIA role and accessible name, case-insensitive substring; [name="Next" s] matches the name exactly. role=checkbox alone matches any name.',
  "label=Email matches a form control by its label text. placeholder=Search matches by placeholder. Both follow the quoting rule of text=.",
  "xpath=//form//button runs XPath.",
  "CSS and text= also search open shadow roots.",
].join(" ");

const matchProperties = {
  selector: { type: "string", minLength: 1, description: `The element selector. ${SELECTOR_RULE}` },
  ...frameIdProperty,
  nth: {
    type: "integer",
    description: "The zero-based index among the matches after hasText and has. -1 is the last match. Default 0. An action on several matches uses this one and does not fail.",
  },
  hasText: { type: "string", description: "Keep only matches whose visible text contains this string, case-insensitive." },
  has: { type: "string", description: "Keep only matches that hold a descendant matching this selector, with the same selector syntax." },
} as const;

const ACTIONABLE =
  "The tool waits until the match is attached and visible with a non-empty box, scrolls it into view with a human wheel when it lies outside the viewport, then acts. No match in time fails with timeout.";

function locatorTool(
  name: string,
  description: string,
  extra: Record<string, unknown> = {},
  required: string[] = [],
  withTimeout = true,
): McpToolDefinition {
  return {
    name,
    description,
    inputSchema: {
      type: "object",
      properties: {
        ...matchProperties,
        ...extra,
        ...(withTimeout ? timeoutProperty(LOCATOR_TIMEOUT_MS_DEFAULT, "a matching element") : {}),
      },
      required: ["selector", ...required],
      additionalProperties: false,
    },
  };
}

const positionProperty = {
  position: {
    type: "object",
    properties: {
      x: { type: "number", description: "CSS pixels from the left edge of the element box." },
      y: { type: "number", description: "CSS pixels from the top edge of the element box." },
    },
    required: ["x", "y"],
    additionalProperties: false,
    description: "Where in the element to click. Default a human point near the centre.",
  },
} as const;

const textProperty = { text: { type: "string", description: "The text to type." } } as const;

export const locatorTools: readonly McpToolDefinition[] = [
  locatorTool("locator_click", `Click the element with a human mouse path, or tap it on a touch profile. ${ACTIONABLE}`, { ...positionProperty, ...buttonProperty, ...modifiersProperty }),
  locatorTool("locator_dblclick", `Double-click the element with a human mouse path. ${ACTIONABLE}`, { ...positionProperty, ...modifiersProperty }),
  locatorTool("locator_hover", `Move the human mouse path onto the element and rest there. A touch profile fails with hover_not_supported_on_touch. ${ACTIONABLE}`, { ...positionProperty }),
  locatorTool(
    "locator_hold",
    `Press the mouse button inside the element, hold it still there for durationMs, then release it: a press-and-hold, as a captcha asks. A match inside a cross-origin frame works. On a touch profile it is a touch press-and-hold. ${ACTIONABLE}`,
    { ...holdDurationProperty, ...positionProperty },
    ["durationMs"],
  ),
  locatorTool("locator_fill", `Replace the value of a text field: click to focus, select the whole value with Control+A (Meta+A on a macOS device), delete it with a trusted Backspace, then type the text with human timing. An empty text clears the field. ${ACTIONABLE}`, { ...textProperty }, ["text"]),
  locatorTool("locator_type", `Type text into the element with human timing after the current value. A focus click comes first when the element lacks focus. ${ACTIONABLE}`, { ...textProperty }, ["text"]),
  locatorTool("locator_press", `Press one key or one chord, such as Control+a, in the element with human timing. A focus click comes first when the element lacks focus. ${ACTIONABLE}`, { ...keyChordProperties }, ["key"]),
  locatorTool("locator_focus", "Focus the element with el.focus() in the isolated world. The page gets focus events as for a script focus, with no input event. Waits until the element is attached; no match in time fails with timeout."),
  locatorTool("locator_blur", "Remove focus from the element with el.blur() in the isolated world. The page gets blur events as for a script blur. Waits until the element is attached; no match in time fails with timeout."),
  locatorTool("locator_check", `Make a checkbox or radio checked. When it is unchecked, click it, or its label when the box itself is hidden; when it is checked already, do nothing. ${ACTIONABLE}`),
  locatorTool("locator_uncheck", `Make a checkbox unchecked. When it is checked, click it, or its label when the box itself is hidden; when it is unchecked already, do nothing. ${ACTIONABLE}`),
  locatorTool(
    "locator_select_option",
    `Select one option of a select element: focus it, then press arrow keys until the option is selected, so the page gets trusted input and change events. Give value or label. An option that does not exist fails with timeout after timeoutMs. ${ACTIONABLE}`,
    {
      value: { type: "string", description: "The value attribute of the option." },
      label: { type: "string", description: "The visible label of the option, exact match." },
    },
  ),
  locatorTool(
    "locator_set_input_files",
    "Click the element that opens the page's file chooser with a human gesture, and answer the chooser with these files. It covers a visible or hidden file input and showOpenFilePicker. No dialog opens. The tool waits until the match is attached, then clicks its box when it is visible, else its visible label, scrolled into view with a human wheel. A match with neither fails with invalid_argument: pass the visible control that opens the chooser. No match in time fails with timeout.",
    {
      ...pathsProperty,
      chooserTimeoutMs: { type: "integer", minimum: 0, description: "How long to wait for the page to open the chooser after the click. Default 5000. No chooser fails with file_chooser_not_opened." },
    },
    ["paths"],
  ),
  locatorTool(
    "locator_drag_to",
    `Press the mouse button on the element, move on a human path with the button held, and release it on the target: another element (targetSelector) or an offset in CSS pixels (deltaX and deltaY). Give one of the two. The page gets trusted pointer and mouse events; on a touch profile it is a touch drag. A draggable element starts the page's own drag and drop: the target gets dragenter, dragover and drop, and the source gets dragend. ${ACTIONABLE}`,
    {
      targetSelector: { type: "string", minLength: 1, description: "The selector of the drop target, same syntax as selector." },
      targetFrameId: { type: "string", description: "The frame of the drop target. Default the frameId of the source." },
      targetNth: { type: "integer", description: "The index among the target matches. Default 0." },
      targetHasText: { type: "string", description: "Keep only target matches whose visible text contains this string." },
      deltaX: { type: "number", description: "The horizontal drag distance in CSS pixels from the press point." },
      deltaY: { type: "number", description: "The vertical drag distance in CSS pixels from the press point." },
      ...modifiersProperty,
    },
  ),
  locatorTool("locator_screenshot", `Return a PNG of the viewport clipped to the element box. ${ACTIONABLE}`),
  locatorTool("locator_scroll_into_view", "Scroll with a human wheel until the element box lies inside the viewport. Waits until the element is attached; no match in time fails with timeout."),
  locatorTool(
    "locator_wait_for",
    "Wait until the element reaches a state: attached (in the DOM), detached (not in the DOM), visible (attached with a non-empty box and not hidden by CSS) or hidden (detached or not visible). Returns the count of matches. A wait that runs out fails with timeout.",
    { state: { type: "string", enum: ["attached", "detached", "visible", "hidden"], description: "Default visible." } },
  ),
  locatorTool(
    "locator_query",
    "Read the matches at once, with no wait: count, and for the nth match visible, checked, box (top-level viewport CSS pixels), text (textContent), innerText, value (the input value, a hidden input included) and attribute. With count 0 the other fields are absent. The reads run in the isolated world; the page sees nothing.",
    { attribute: { type: "string", description: "Also return the value of this attribute, or null when the element lacks it." } },
    [],
    false,
  ),
  locatorTool(
    "locator_evaluate",
    "Call a function with the nth matching element and an argument in the isolated world, and return its result as JSON. A Promise resolves before the result returns. Waits until the element is attached; no match in time fails with timeout.",
    {
      script: { type: "string", description: "A function expression, such as (el, arg) => el.dataset[arg]." },
      arg: { description: "A JSON value passed as the second argument." },
    },
    ["script"],
  ),
];
