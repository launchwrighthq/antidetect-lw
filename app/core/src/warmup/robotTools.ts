// The only path from the browsing robot to the engine (spec 2.5, 2.7, D7). The
// guard refuses a tool outside ROBOT_TOOL_ALLOWLIST, world main, a script that
// is not one of ROBOT_SCRIPTS, a locator script and a key other than Enter.
// The typed methods turn each tool result into the shape the robot reads.

import type { FrameInfo, LoadState, LoadWaitState, NavigateToolResult, Snapshot, TabInfo } from "@antidetect/contracts";
import { LINK_READ_SCRIPT, PAGE_READ_SCRIPT, parseLinkRead, parsePageRead, ROBOT_SCRIPTS, RobotReadError, type LinkRead, type PageRead } from "./linkRead.ts";

// Runs one tool with its arguments and returns the JSON body of the result:
// structured content, or { pngBase64 } for a screenshot. A failure throws an
// error with a string code, as ToolDispatcher.run does.
export type ToolRunner = (name: string, args: Record<string, unknown>) => Promise<unknown>;

export const ROBOT_TOOL_ALLOWLIST = [
  "navigate",
  "snapshot",
  "list_frames",
  "load_state",
  "wait_for_load_state",
  "evaluate",
  "click",
  "click_at",
  "type",
  "press_key",
  "scroll",
  "mouse_move",
  "locator_click",
  "list_tabs",
  "close_tab",
  "screenshot",
  "get_cookies",
  "set_dialog_policy",
] as const;

const ALLOWED: ReadonlySet<string> = new Set(ROBOT_TOOL_ALLOWLIST);

export class RobotToolRefused extends Error {
  readonly code = "robot_tool_refused";

  constructor(
    readonly tool: string,
    reason: string,
  ) {
    super(`the warm-up robot refuses ${tool}: ${reason}`);
    this.name = "RobotToolRefused";
  }
}

export function guardRobotCall(name: string, args: Record<string, unknown>): void {
  if (!ALLOWED.has(name)) throw new RobotToolRefused(name, "the tool is not on the robot allowlist");
  if (args.world !== undefined && args.world !== "isolated") throw new RobotToolRefused(name, "only the isolated world is allowed");
  if ("expression" in args) throw new RobotToolRefused(name, "the robot sends no expression");
  if (name === "evaluate") {
    if (typeof args.script !== "string" || !ROBOT_SCRIPTS.includes(args.script)) throw new RobotToolRefused(name, "only the fixed robot scripts run");
  } else if ("script" in args) {
    throw new RobotToolRefused(name, "only evaluate takes a script");
  }
  if (name === "press_key" && args.key !== "Enter") throw new RobotToolRefused(name, "the only key is Enter");
}

export function guardToolRunner(run: ToolRunner): ToolRunner {
  return async (name, args) => {
    guardRobotCall(name, args);
    return run(name, args);
  };
}

// The string code of a tool failure, or undefined for another error.
export function toolErrorCode(error: unknown): string | undefined {
  const code: unknown = typeof error === "object" && error !== null ? (error as { code?: unknown }).code : undefined;
  return typeof code === "string" ? code : undefined;
}

export interface RobotTools {
  navigate(url: string): Promise<NavigateToolResult>;
  snapshot(): Promise<Snapshot>;
  clickAt(x: number, y: number): Promise<void>;
  click(ref: string): Promise<void>;
  type(ref: string, text: string): Promise<void>;
  pressEnter(ref: string): Promise<void>;
  scroll(deltaY: number): Promise<void>;
  mouseMove(x: number, y: number): Promise<void>;
  readLinks(): Promise<LinkRead>;
  readPage(): Promise<PageRead>;
  listFrames(): Promise<FrameInfo[]>;
  // false when no element matched within timeoutMs.
  locatorClick(selector: string, frameId: string, timeoutMs: number): Promise<boolean>;
  listTabs(): Promise<TabInfo[]>;
  closeTab(tab: string): Promise<void>;
  loadState(): Promise<LoadState>;
  waitForLoadState(state: LoadWaitState, minNavigationCount: number, timeoutMs: number): Promise<LoadState>;
  screenshot(): Promise<Buffer>;
  cookieCount(): Promise<number>;
  dismissDialogs(): Promise<void>;
}

function field(result: unknown, name: string, tool: string): unknown {
  if (typeof result !== "object" || result === null) throw new RobotReadError(`${tool} returned no object`);
  const value = (result as Record<string, unknown>)[name];
  if (value === undefined) throw new RobotReadError(`${tool} returned no ${name}`);
  return value;
}

function arrayField<T>(result: unknown, name: string, tool: string): T[] {
  const value = field(result, name, tool);
  if (!Array.isArray(value)) throw new RobotReadError(`${tool} returned ${name} that is not an array`);
  return value as T[];
}

export function createRobotTools(run: ToolRunner): RobotTools {
  const call = guardToolRunner(run);

  async function evaluate(script: string): Promise<unknown> {
    const result = await call("evaluate", { script, world: "isolated" });
    if (field(result, "ok", "evaluate") !== true) {
      throw new RobotReadError(`the robot read failed: ${String((result as { error?: unknown }).error)}`);
    }
    return (result as { json?: unknown }).json;
  }

  return {
    navigate: async (url) => (await call("navigate", { url, waitUntil: "domcontentloaded" })) as NavigateToolResult,
    snapshot: async () => (await call("snapshot", {})) as Snapshot,
    clickAt: async (x, y) => void (await call("click_at", { x, y })),
    click: async (ref) => void (await call("click", { ref })),
    type: async (ref, text) => void (await call("type", { ref, text })),
    pressEnter: async (ref) => void (await call("press_key", { ref, key: "Enter" })),
    scroll: async (deltaY) => void (await call("scroll", { deltaX: 0, deltaY })),
    mouseMove: async (x, y) => void (await call("mouse_move", { x, y })),
    readLinks: async () => parseLinkRead(await evaluate(LINK_READ_SCRIPT)),
    readPage: async () => parsePageRead(await evaluate(PAGE_READ_SCRIPT)),
    listFrames: async () => arrayField<FrameInfo>(await call("list_frames", {}), "frames", "list_frames"),
    async locatorClick(selector, frameId, timeoutMs) {
      try {
        await call("locator_click", { selector, frameId, timeoutMs });
        return true;
      } catch (error) {
        if (toolErrorCode(error) === "timeout") return false;
        throw error;
      }
    },
    listTabs: async () => arrayField<TabInfo>(await call("list_tabs", {}), "tabs", "list_tabs"),
    closeTab: async (tab) => void (await call("close_tab", { tab })),
    loadState: async () => (await call("load_state", {})) as LoadState,
    waitForLoadState: async (state, minNavigationCount, timeoutMs) =>
      (await call("wait_for_load_state", { state, minNavigationCount, timeoutMs })) as LoadState,
    async screenshot() {
      const png = field(await call("screenshot", {}), "pngBase64", "screenshot");
      if (typeof png !== "string") throw new RobotReadError("screenshot returned pngBase64 that is not a string");
      return Buffer.from(png, "base64");
    },
    cookieCount: async () => arrayField<unknown>(await call("get_cookies", {}), "cookies", "get_cookies").length,
    dismissDialogs: async () => void (await call("set_dialog_policy", { action: "dismiss" })),
  };
}
