// The tab tools of agent-control spec 2.13 and tab pin spec 2.2. list_tabs and
// new_tab get the unbound controller. close_tab, pin_tab, unpin_tab and
// move_tab get one bound to their tab, which leaves the closeTab, pinTab and
// moveTab params as written. The engine codes reach the agent as they are.

import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { MoveTabParams, NewTabParams } from "@antidetect/contracts";
import type { EngineController } from "./engineController.ts";
import { optionalBoolean, optionalString, requireString, type ToolArgs } from "./toolArgs.ts";
import { jsonResult, ToolError } from "./toolResults.ts";

export async function listTabs(controller: EngineController): Promise<CallToolResult> {
  return jsonResult(await controller.call("listTabs", {}));
}

export async function newTab(controller: EngineController, args: ToolArgs): Promise<CallToolResult> {
  const url = optionalString(args, "url");
  const window = optionalBoolean(args, "window");
  const params: NewTabParams = {};
  if (url !== undefined) params.url = url;
  if (window !== undefined) params.window = window;
  return jsonResult(await controller.call("newTab", params));
}

export async function closeTab(controller: EngineController, args: ToolArgs): Promise<CallToolResult> {
  return jsonResult(await controller.call("closeTab", { tab: requireString(args, "tab") }));
}

export async function pinTab(controller: EngineController, args: ToolArgs): Promise<CallToolResult> {
  return jsonResult(await controller.call("pinTab", { tab: requireString(args, "tab"), pinned: true }));
}

export async function unpinTab(controller: EngineController, args: ToolArgs): Promise<CallToolResult> {
  return jsonResult(await controller.call("pinTab", { tab: requireString(args, "tab"), pinned: false }));
}

// A bad index or a call with neither index nor window fails with
// invalid_argument before the engine sees it (tab pin spec 2.2).
export async function moveTab(controller: EngineController, args: ToolArgs): Promise<CallToolResult> {
  const index = args["index"];
  const window = args["window"];
  if (index !== undefined && !(typeof index === "number" && Number.isInteger(index) && index >= 0)) {
    throw new ToolError("invalid_argument", "index must be an integer of 0 or more");
  }
  if (window !== undefined && typeof window !== "string") throw new ToolError("invalid_argument", "window must be a string");
  if (index === undefined && window === undefined) throw new ToolError("invalid_argument", "move_tab needs index, window or both");
  const params: MoveTabParams = { tab: requireString(args, "tab") };
  if (index !== undefined) params.index = index;
  if (window !== undefined) params.window = window;
  return jsonResult(await controller.call("moveTab", params));
}
