// Each MCP tool of mcpTools.ts maps to one or more engine actions on the
// EngineController. navigate, snapshot and the rest are the actions a person
// takes, so an agent session matches a person session (spec 2.7). A handler
// returns a CallToolResult: JSON for page state, an image block for a screenshot.
// list_profiles needs no controller, so the dispatcher answers it. A handler of a
// tab-scoped tool gets a controller the dispatcher bound to the tab (tabTarget.ts).

import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { A11yNode, EvaluateWorld, HistoryAction, LoadWaitState, Snapshot } from "@antidetect/contracts";
import type { EngineController, ToolHandler } from "./engineController.ts";
import { downloadToolHandlers } from "./downloadToolHandlers.ts";
import { extensionToolHandlers } from "./extensionToolHandlers.ts";
import { dropFiles, getCookies, setInputFiles } from "./fileToolHandlers.ts";
import { heldInputToolHandlers } from "./heldInputToolHandlers.ts";
import { optionalModifiers, optionalWaypoints, readButton, readKeyChord, requireHoldDuration } from "./inputArgs.ts";
import { locatorActionTools } from "./locator/locatorActionTools.ts";
import { locatorReadTools } from "./locator/locatorReadTools.ts";
import { networkToolHandlers } from "./networkToolHandlers.ts";
import { LOAD_WAIT_STATES, pageToolHandlers } from "./pageToolHandlers.ts";
import { Deadline, delay, WAIT_TIMEOUT_MS_DEFAULT } from "./polling.ts";
import { sessionToolHandlers } from "./sessionToolHandlers.ts";
import { closeTab, listTabs, moveTab, newTab, pinTab, unpinTab } from "./tabToolHandlers.ts";
import {
  compact,
  optionalBoolean,
  optionalBox,
  optionalEnum,
  optionalNumber,
  optionalString,
  requireNumber,
  requireString,
  type ToolArgs,
} from "./toolArgs.ts";
import { jsonResult, ToolArgumentError } from "./toolResults.ts";

export type { ToolHandler } from "./engineController.ts";

// Every input tool sets humanInput true. The engine replays the planned gesture
// into its own window, so the page reads trusted input (agent-control spec D6).
const HUMAN_INPUT = true;

const DEFAULT_WAIT_TIMEOUT_MS = 5000;
const WAIT_POLL_INTERVAL_MS = 50;

const EVALUATE_WORLDS: readonly EvaluateWorld[] = ["isolated", "main"];

const coreToolHandlers: Readonly<Record<string, ToolHandler>> = {
  navigate,
  go_back: (controller, args) => goHistory(controller, args, "back"),
  go_forward: (controller, args) => goHistory(controller, args, "forward"),
  reload: (controller, args) => goHistory(controller, args, "reload"),
  snapshot: async (controller) => jsonResult(await controller.call("snapshot", {})),
  screenshot: async (controller, args) => {
    const ref = optionalString(args, "ref");
    const clip = optionalBox(args, "clip");
    const frameId = optionalString(args, "frameId");
    if (ref !== undefined && (clip !== undefined || frameId !== undefined)) {
      throw new ToolArgumentError("ref goes alone, without clip or frameId");
    }
    const shot = await controller.call("screenshot", compact({ ref, clip, frameId }));
    return { content: [{ type: "image", data: shot.dataBase64, mimeType: "image/png" }] };
  },
  click: async (controller, args) => pointer(controller, "click", requireString(args, "ref")),
  double_click: async (controller, args) => {
    const ref = requireString(args, "ref");
    await controller.call("click", { ref, humanInput: HUMAN_INPUT });
    await controller.call("click", { ref, humanInput: HUMAN_INPUT });
    return jsonResult({ ok: true });
  },
  hover: async (controller, args) => pointer(controller, "hover", requireString(args, "ref")),
  mouse_move: async (controller, args) => {
    await controller.pointAt({ kind: "move", x: requireNumber(args, "x"), y: requireNumber(args, "y") });
    return jsonResult({ ok: true });
  },
  click_at: (controller, args) => clickAtPoint(controller, args, "click"),
  double_click_at: (controller, args) => clickAtPoint(controller, args, "doubleClick"),
  mouse_drag: async (controller, args) => {
    const x = requireNumber(args, "fromX");
    const y = requireNumber(args, "fromY");
    const toX = requireNumber(args, "toX");
    const toY = requireNumber(args, "toY");
    const button = readButton(args);
    const extra = compact({ modifiers: optionalModifiers(args), via: optionalWaypoints(args) });
    await controller.pointAt({ kind: "drag", x, y, toX, toY, button, ...extra });
    return jsonResult({ ok: true });
  },
  mouse_press: async (controller, args) => {
    const x = requireNumber(args, "x");
    const y = requireNumber(args, "y");
    const button = readButton(args);
    const durationMs = requireHoldDuration(args);
    await controller.pointAt({ kind: "hold", x, y, button, durationMs });
    return jsonResult({ ok: true });
  },
  keyboard_press: async (controller, args) => {
    await controller.keyboard({ kind: "press", ...readKeyChord(args) });
    return jsonResult({ ok: true });
  },
  keyboard_type: async (controller, args) => {
    await controller.keyboard({ kind: "type", text: requireString(args, "text") });
    return jsonResult({ ok: true });
  },
  type: async (controller, args) => {
    await controller.call("type", {
      ref: requireString(args, "ref"),
      text: requireString(args, "text"),
      humanInput: HUMAN_INPUT,
    });
    return jsonResult({ ok: true });
  },
  press_key: pressKey,
  scroll: async (controller, args) => {
    const ref = optionalString(args, "ref");
    const deltaX = requireNumber(args, "deltaX");
    const deltaY = requireNumber(args, "deltaY");
    const params = ref !== undefined ? { ref, deltaX, deltaY } : { deltaX, deltaY };
    await controller.call("scroll", { ...params, humanInput: HUMAN_INPUT });
    return jsonResult({ ok: true });
  },
  wait_for: (controller, args) => waitFor(controller, args),
  read_console: async (controller) => jsonResult(await controller.call("readConsole", {})),
  read_network: async (controller) => jsonResult(await controller.call("readNetwork", {})),
  evaluate: async (controller, args) => {
    const script = requireString(args, "script");
    const world = optionalEnum(args, "world", EVALUATE_WORLDS);
    const frameId = optionalString(args, "frameId");
    return jsonResult(await controller.call("evaluate", compact({ script, world, frameId })));
  },
  set_input_files: setInputFiles,
  drop_files: dropFiles,
  get_cookies: getCookies,
  list_tabs: listTabs,
  new_tab: newTab,
  close_tab: closeTab,
  pin_tab: pinTab,
  unpin_tab: unpinTab,
  move_tab: moveTab,
};

export const toolHandlers: Readonly<Record<string, ToolHandler>> = {
  ...coreToolHandlers,
  ...networkToolHandlers,
  ...downloadToolHandlers,
  ...pageToolHandlers,
  ...heldInputToolHandlers,
  ...sessionToolHandlers,
  ...locatorActionTools,
  ...locatorReadTools,
  ...extensionToolHandlers,
};

// The engine answers navigate and goHistory at commit; the load state wait then runs.
async function navigate(controller: EngineController, args: ToolArgs): Promise<CallToolResult> {
  const url = requireString(args, "url");
  const waitUntil = optionalEnum(args, "waitUntil", LOAD_WAIT_STATES) ?? "load";
  const result = await controller.call("navigate", { url });
  await waitForLoad(controller, waitUntil);
  return jsonResult(compact({ url: result.url, status: result.status }));
}

// No entry to go to fails in the engine with no_history (agent-input-gaps spec 2.4).
async function goHistory(controller: EngineController, args: ToolArgs, action: HistoryAction): Promise<CallToolResult> {
  const waitUntil = optionalEnum(args, "waitUntil", LOAD_WAIT_STATES) ?? "load";
  const { url } = await controller.call("goHistory", { action });
  await waitForLoad(controller, waitUntil);
  return jsonResult({ url });
}

async function waitForLoad(controller: EngineController, waitUntil: LoadWaitState): Promise<void> {
  if (waitUntil === "commit") return;
  await controller.call("waitForLoadState", { state: waitUntil, timeoutMs: WAIT_TIMEOUT_MS_DEFAULT });
}

async function clickAtPoint(controller: EngineController, args: ToolArgs, kind: "click" | "doubleClick"): Promise<CallToolResult> {
  const x = requireNumber(args, "x");
  const y = requireNumber(args, "y");
  const button = readButton(args);
  await controller.pointAt({ kind, x, y, button, ...compact({ modifiers: optionalModifiers(args) }) });
  return jsonResult({ ok: true });
}

// The engine press method carries no modifier, so a chord focuses the element
// as press does and then sends the key with its modifiers.
async function pressKey(controller: EngineController, args: ToolArgs): Promise<CallToolResult> {
  const ref = requireString(args, "ref");
  const { key, modifiers } = readKeyChord(args);
  if (modifiers === undefined) {
    await controller.call("press", { ref, key, humanInput: HUMAN_INPUT });
    return jsonResult({ ok: true });
  }
  const snapshot = await controller.call("snapshot", {});
  if (snapshot.focusedRef !== ref) await controller.call("click", { ref, humanInput: HUMAN_INPUT });
  await controller.keyboard({ kind: "press", key, modifiers });
  return jsonResult({ ok: true });
}

async function pointer(
  controller: EngineController,
  method: "click" | "hover",
  ref: string,
): Promise<CallToolResult> {
  await controller.call(method, { ref, humanInput: HUMAN_INPUT });
  return jsonResult({ ok: true });
}

async function waitFor(controller: EngineController, args: ToolArgs): Promise<CallToolResult> {
  const text = optionalString(args, "text");
  const ref = optionalString(args, "ref");
  const networkIdle = optionalBoolean(args, "networkIdle");
  const deadline = new Deadline(optionalNumber(args, "timeoutMs") ?? DEFAULT_WAIT_TIMEOUT_MS);
  for (;;) {
    const snapshot = await controller.call("snapshot", {});
    const textOk = text === undefined || snapshotHasText(snapshot, text);
    const refOk = ref === undefined || snapshotHasRef(snapshot, ref);
    const idleOk = networkIdle !== true || (await networkIsIdle(controller));
    if (textOk && refOk && idleOk) return jsonResult({ ok: true });
    if (deadline.passed()) throw deadline.timeout("wait_for");
    await delay(WAIT_POLL_INTERVAL_MS);
  }
}

async function networkIsIdle(controller: EngineController): Promise<boolean> {
  const { requests } = await controller.call("readNetwork", {});
  return requests.every((request) => request.endedAt !== undefined);
}

function snapshotHasRef(snapshot: Snapshot, ref: string): boolean {
  return snapshot.elements.some((element) => element.ref === ref);
}

function snapshotHasText(snapshot: Snapshot, text: string): boolean {
  if (snapshot.title.includes(text)) return true;
  return nodeHasText(snapshot.tree, text);
}

function nodeHasText(node: A11yNode, text: string): boolean {
  if (node.name.includes(text)) return true;
  if (node.value !== undefined && node.value.includes(text)) return true;
  return node.children.some((child) => nodeHasText(child, text));
}
