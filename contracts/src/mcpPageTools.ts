// Frame, page state, cookie, dialog, mouse and keyboard tools (browser-client
// spec 2.5 to 2.7). wait_for_url, wait_for_function and page_content compose
// existing engine methods; the rest map to one engine method each.

import { FRAME_EVENT_RING_ENTRIES } from "./engineFrames.ts";
import { DIALOG_DELAY_MS, DIALOG_HISTORY_ENTRIES } from "./engineIpc.ts";
import {
  buttonProperty,
  frameIdProperty,
  holdDurationProperty,
  keyChordProperties,
  MAX_DRAG_WAYPOINTS,
  modifiersProperty,
  sinceProperties,
  timeoutProperty,
  type McpToolDefinition,
} from "./mcpSchema.ts";

const loadStates = ["commit", "domcontentloaded", "load", "networkidle"] as const;

const cookieSchema = {
  type: "object",
  properties: {
    name: { type: "string" },
    value: { type: "string" },
    url: { type: "string", description: "Derive domain, path and secure from this URL when they are absent." },
    domain: { type: "string", description: "A leading dot sets a domain cookie; no dot sets a host cookie." },
    path: { type: "string", description: "Default /." },
    expires: { type: "number", description: "Seconds since the Unix epoch. -1 or absent for a session cookie." },
    httpOnly: { type: "boolean" },
    secure: { type: "boolean" },
    sameSite: { type: "string", enum: ["Strict", "Lax", "None", "Unspecified"] },
    partitionKey: {
      type: "object",
      description: "Write a partitioned (CHIPS) cookie. Chromium refuses a partitioned cookie that is not secure.",
      properties: {
        topLevelSite: { type: "string", description: "A scheme and a site, such as https://example.com." },
        hasCrossSiteAncestor: { type: "boolean" },
      },
      required: ["topLevelSite", "hasCrossSiteAncestor"],
      additionalProperties: false,
    },
  },
  required: ["name", "value"],
  additionalProperties: false,
} as const;

export const pageTools: readonly McpToolDefinition[] = [
  {
    name: "list_frames",
    description: "List every frame of the page, the main frame first, then each child frame in document order. Each frame has frameId, parentFrameId, url, name, origin, isOOPIF (out of process), box in top-level viewport CSS pixels, visible and loadState. Pass a frameId to evaluate, screenshot, page_content and the locator tools to work inside that frame, a cross-origin frame included.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "frame_events",
    description: `Return the frame events after since, in seq order, with cursor for the next call: attached, detached, navigationStarted, redirected, committed, failed, domContentLoaded and load, each with frameId, url and time. The engine keeps the last ${FRAME_EVENT_RING_ENTRIES} events; truncated is true when older events were lost.`,
    inputSchema: { type: "object", properties: { ...sinceProperties }, additionalProperties: false },
  },
  {
    name: "load_state",
    description: "Return the main-frame load state at once: navigationCount (committed cross-document navigations, error pages excluded), url, phase (commit, domcontentloaded or load), idle (no request in flight for 500 ms), status and lastNetError.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "wait_for_load_state",
    description: "Wait until the main frame reaches a load state, and return the load state. To wait for the navigation that an action starts, read navigationCount with load_state before the action and pass that value plus one as minNavigationCount. A main-frame navigation that fails during the wait fails the call with navigation_failed and its ERR_* name.",
    inputSchema: {
      type: "object",
      properties: {
        state: { type: "string", enum: loadStates, description: "networkidle is load plus no request in flight for 500 ms. Default load." },
        minNavigationCount: { type: "integer", minimum: 0, description: "Wait first until navigationCount reaches this value." },
        ...timeoutProperty(30000, "the state"),
      },
      additionalProperties: false,
    },
  },
  {
    name: "wait_for_url",
    description: 'Wait until the main frame commits a URL that matches the glob, then until the load state, and return the url. "*" matches any run of characters, every other character is literal, and the glob must match the whole URL. A URL that matches already returns at once.',
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "The URL glob, such as https://app.example.com/dashboard*." },
        state: { type: "string", enum: loadStates, description: "The load state to reach after the match. Default commit." },
        ...timeoutProperty(30000, "the URL"),
      },
      required: ["url"],
      additionalProperties: false,
    },
  },
  {
    name: "wait_for_function",
    description: "Evaluate a JavaScript expression every pollingMs until its value is truthy, and return that value as JSON. A Promise resolves before the test. The default isolated world hides the calls from the page; world main reads page globals, and the page can observe those calls. A script error fails the call at once.",
    inputSchema: {
      type: "object",
      properties: {
        expression: { type: "string", description: "The expression to test, such as document.querySelector('#done') !== null." },
        world: { type: "string", enum: ["isolated", "main"], description: "isolated (default) or main." },
        ...frameIdProperty,
        pollingMs: { type: "integer", minimum: 10, description: "The gap between two tests. Default 100." },
        ...timeoutProperty(30000, "a truthy value"),
      },
      required: ["expression"],
      additionalProperties: false,
    },
  },
  {
    name: "page_content",
    description: "Return the HTML of the page, or of one frame, as the DOM holds it now (document.documentElement.outerHTML), with the frame url. It reads in the isolated world; the page sees nothing.",
    inputSchema: { type: "object", properties: { ...frameIdProperty }, additionalProperties: false },
  },
  {
    name: "set_cookies",
    description: "Write cookies into the profile cookie store from the browser process, httpOnly cookies included. No page and no script take part. Give url or domain for each cookie. A cookie from get_cookies is valid input. Returns one result per cookie with ok and, on a refusal, the Chromium exclusion reason.",
    inputSchema: {
      type: "object",
      properties: { cookies: { type: "array", items: cookieSchema, minItems: 1, description: "The cookies to write." } },
      required: ["cookies"],
      additionalProperties: false,
    },
  },
  {
    name: "clear_cookies",
    description: "Delete cookies from the profile cookie store and return the count removed. With no argument it deletes every cookie.",
    inputSchema: {
      type: "object",
      properties: {
        domain: { type: "string", description: "Delete only cookies of this domain and its subdomains, such as example.com." },
        name: { type: "string", description: "Delete only cookies with this name." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "set_dialog_policy",
    description: "Set how the browser answers alert, confirm, prompt and beforeunload dialogs. accept or dismiss answers each dialog after a random delay inside the range, and dismiss accepts a beforeunload so the page leaves; show gives it to the normal dialog, which blocks the page until a person answers. The engine records every dialog for read_dialogs.",
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["accept", "dismiss", "show"], description: "The answer for each dialog." },
        promptText: { type: "string", description: "The text an accepted prompt returns. Default the prompt's own default value." },
        minDelayMs: { type: "integer", minimum: 0, maximum: DIALOG_DELAY_MS.limit, description: `The shortest delay before the answer. Default ${DIALOG_DELAY_MS.min}.` },
        maxDelayMs: { type: "integer", minimum: 0, maximum: DIALOG_DELAY_MS.limit, description: `The longest delay before the answer. Default ${DIALOG_DELAY_MS.max}.` },
      },
      required: ["action"],
      additionalProperties: false,
    },
  },
  {
    name: "read_dialogs",
    description: `Return the dialogs after since, in seq order, with cursor for the next call. Each has type, message, defaultPrompt, frameId, url, action, outcome (accepted, dismissed or pending) and times. The engine keeps the last ${DIALOG_HISTORY_ENTRIES} dialogs.`,
    inputSchema: { type: "object", properties: { ...sinceProperties }, additionalProperties: false },
  },
  {
    name: "mouse_drag",
    description: `Press the mouse button at one viewport point, move on a human path to another point with the button held, and release it there. via adds up to ${MAX_DRAG_WAYPOINTS} waypoints: the path passes through each one in order and the button stays down from the first press to the last release. Points are CSS pixels of the top-level page viewport. The page gets trusted pointer and mouse events; on a touch profile it is a touch drag. A point or a waypoint outside the viewport fails with out_of_viewport.`,
    inputSchema: {
      type: "object",
      properties: {
        fromX: { type: "number", description: "Start point, horizontal CSS pixels from the left edge." },
        fromY: { type: "number", description: "Start point, vertical CSS pixels from the top edge." },
        toX: { type: "number", description: "End point, horizontal CSS pixels from the left edge." },
        toY: { type: "number", description: "End point, vertical CSS pixels from the top edge." },
        via: {
          type: "array",
          maxItems: MAX_DRAG_WAYPOINTS,
          items: {
            type: "object",
            properties: { x: { type: "number" }, y: { type: "number" } },
            required: ["x", "y"],
            additionalProperties: false,
          },
          description: `Waypoints between the start and the end point, in order, at most ${MAX_DRAG_WAYPOINTS}. More fail with invalid_argument.`,
        },
        ...buttonProperty,
        ...modifiersProperty,
      },
      required: ["fromX", "fromY", "toX", "toY"],
      additionalProperties: false,
    },
  },
  {
    name: "mouse_press",
    description: "Press the mouse button at one viewport point, hold it still there for durationMs, then release it: a press-and-hold, as a captcha asks. The point is CSS pixels of the top-level page viewport. The page gets trusted pointer and mouse events; on a touch profile it is a touch press-and-hold. The hold takes any duration of 1 ms or more, with no upper limit and no clamp. A point outside the viewport fails with out_of_viewport.",
    inputSchema: {
      type: "object",
      properties: {
        x: { type: "number", description: "Horizontal CSS pixels from the left edge." },
        y: { type: "number", description: "Vertical CSS pixels from the top edge." },
        ...holdDurationProperty,
        ...buttonProperty,
      },
      required: ["x", "y", "durationMs"],
      additionalProperties: false,
    },
  },
  {
    name: "keyboard_press",
    description: "Press one key or one chord, such as Control+a, in the element that holds focus now, with human timing. No click comes first.",
    inputSchema: {
      type: "object",
      properties: { ...keyChordProperties },
      required: ["key"],
      additionalProperties: false,
    },
  },
  {
    name: "keyboard_type",
    description: "Type text into the element that holds focus now, with human dwell and flight timing. No click comes first. A focused element that takes no text within 500 ms fails with text_input_unavailable.",
    inputSchema: {
      type: "object",
      properties: { text: { type: "string", description: "The text to type." } },
      required: ["text"],
      additionalProperties: false,
    },
  },
];
