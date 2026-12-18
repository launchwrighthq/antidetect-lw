// Frame, load state and page content tools (browser-client spec 2.5, 2.6).
// wait_for_url, wait_for_function and page_content compose engine methods; the
// rest map to one engine method each.

import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { EvaluateWorld, LoadWaitState, PageContentResult, WaitForFunctionResult } from "@antidetect/contracts";
import type { EngineController, ToolHandler } from "./engineController.ts";
import { deadlineFrom, pollUntil, urlGlobMatcher } from "./polling.ts";
import { compact, optionalEnum, optionalInteger, optionalString, requireString, type ToolArgs } from "./toolArgs.ts";
import { jsonResult, ToolArgumentError } from "./toolResults.ts";

export const LOAD_WAIT_STATES: readonly LoadWaitState[] = ["commit", "domcontentloaded", "load", "networkidle"];
const EVALUATE_WORLDS: readonly EvaluateWorld[] = ["isolated", "main"];
const FUNCTION_POLLING_MS_DEFAULT = 100;

const PAGE_CONTENT_SCRIPT =
  '({ url: location.href, html: document.documentElement ? document.documentElement.outerHTML : "" })';

export function cursorParams(args: ToolArgs) {
  return compact({ since: optionalInteger(args, "since"), limit: optionalInteger(args, "limit", 1) });
}

// The URL test polls readLoadState, whose url is the committed main-frame URL.
// The load state wait then gets the time that is left.
async function waitForUrl(controller: EngineController, args: ToolArgs): Promise<CallToolResult> {
  const glob = requireString(args, "url");
  const state = optionalEnum(args, "state", LOAD_WAIT_STATES) ?? "commit";
  const deadline = deadlineFrom(args);
  const matches = urlGlobMatcher(glob);
  const url = await pollUntil(deadline, `wait_for_url: no committed main-frame URL matched ${glob}`, async () => {
    const load = await controller.call("readLoadState", {});
    return matches(load.url) ? load.url : undefined;
  });
  if (state !== "commit") await controller.call("waitForLoadState", { state, timeoutMs: deadline.remaining() });
  return jsonResult({ url });
}

function truthy(value: unknown): boolean {
  return value !== null && value !== false && value !== 0 && value !== "";
}

async function waitForFunction(controller: EngineController, args: ToolArgs): Promise<CallToolResult> {
  const expression = requireString(args, "expression");
  const world = optionalEnum(args, "world", EVALUATE_WORLDS) ?? "isolated";
  const frameId = optionalString(args, "frameId");
  const pollingMs = optionalInteger(args, "pollingMs", 10) ?? FUNCTION_POLLING_MS_DEFAULT;
  const deadline = deadlineFrom(args);
  const params = compact({ script: expression, world, frameId });
  const result = await pollUntil<WaitForFunctionResult>(
    deadline,
    `wait_for_function: ${expression} stayed falsy`,
    async () => {
      const answer = await controller.call("evaluate", params);
      if (!answer.ok) throw new ToolArgumentError(`wait_for_function: the expression threw: ${answer.error ?? "no error text"}`);
      return truthy(answer.json) ? { json: answer.json } : undefined;
    },
    pollingMs,
  );
  return jsonResult(result);
}

async function pageContent(controller: EngineController, args: ToolArgs): Promise<CallToolResult> {
  const frameId = optionalString(args, "frameId");
  const answer = await controller.call("evaluate", compact({ script: PAGE_CONTENT_SCRIPT, world: "isolated" as const, frameId }));
  const content = answer.json as PageContentResult | null;
  if (!answer.ok || content === null || typeof content.html !== "string") {
    throw new Error(`page_content could not read the document: ${answer.ok ? JSON.stringify(answer.json) : answer.error}`);
  }
  return jsonResult({ url: content.url, html: content.html });
}

export const pageToolHandlers: Readonly<Record<string, ToolHandler>> = {
  list_frames: async (controller) => jsonResult(await controller.call("listFrames", {})),
  frame_events: async (controller, args) => jsonResult(await controller.call("readFrameEvents", cursorParams(args))),
  load_state: async (controller) => jsonResult(await controller.call("readLoadState", {})),
  wait_for_load_state: async (controller, args) => {
    const state = optionalEnum(args, "state", LOAD_WAIT_STATES) ?? "load";
    const minNavigationCount = optionalInteger(args, "minNavigationCount");
    const timeoutMs = deadlineFrom(args).timeoutMs;
    return jsonResult(await controller.call("waitForLoadState", compact({ state, minNavigationCount, timeoutMs })));
  },
  wait_for_url: waitForUrl,
  wait_for_function: waitForFunction,
  page_content: pageContent,
};
