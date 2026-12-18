// @antidetect/mcp hosts the MCP server of spec section 2.7. It exposes the tool
// definitions from the contracts over the @modelcontextprotocol/sdk transport,
// and drives the launched profile that the ControllerResolver names. Each tool maps to
// a human-shaped action, so an agent session matches a person session.

import { mcpTools, type McpToolDefinition } from "@antidetect/contracts";

export const toolDefinitions: readonly McpToolDefinition[] = mcpTools;

export {
  ProfileFilterError,
  ProfileSelectionError,
  type ControllerResolver,
  type EngineController,
  type KeyAction,
  type PointAction,
  type ProfileInfo,
  type ProfileListFilter,
  type ProfileSelectionCode,
  type ResolvedController,
} from "./engineController.ts";
export {
  createToolDispatcher,
  type AgentGuard,
  type InputGuard,
  type ToolDispatcher,
  type ToolDispatcherOptions,
} from "./toolDispatcher.ts";
export type { CookieFileService, CookieImportInput } from "./cookieFileToolHandlers.ts";
export type { CaptchaSolverPort, DetectedCaptcha } from "./captchaToolHandlers.ts";
export type { ProfileLifecyclePort, ProfileRef } from "./profileToolHandlers.ts";
export type { ExtensionLifecyclePort } from "./extensionToolHandlers.ts";
export type { BackupPort } from "./backupToolHandlers.ts";
export type { ProxyRulePort } from "./proxyToolHandlers.ts";
export { INPUT_TOOLS, isInputTool } from "./inputTools.ts";
// The locator pieces that the core sync follower runner reuses (window-synchronizer spec 2.4).
export { actionable, aimPoint, clickAt, scrollDelta, visibleBox } from "./locator/locatorGestures.ts";
export { inspect, runScript, topViewport, type ElementState, type LocatorTarget } from "./locator/locatorState.ts";
export { Deadline } from "./polling.ts";
export { ToolArgumentError, ToolError, toolResultJson } from "./toolResults.ts";
export { createMcpServer, mcpServerOn, MCP_SERVER_NAME, MCP_SERVER_VERSION } from "./server.ts";
export {
  startMcpServer,
  createMcpServerHost,
  DEFAULT_MCP_HOST,
  DEFAULT_MCP_PORT,
  type McpAuthorize,
  type McpRunAs,
  type McpServer,
  type McpServerOptions,
  type McpServerHandle,
  type McpListenAddress,
} from "./listen.ts";
