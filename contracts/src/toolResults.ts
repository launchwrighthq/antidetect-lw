// Result shapes of the browser-client tools (spec 2.8) that do not pass one
// engine result through unchanged. The MCP server and the HTTP tool route
// return these, and the Python client reads them.

import type { CapturedBody, ResponseWaitOutcome } from "./engineCapture.ts";
import type { Box } from "./engineIpc.ts";

// The tool route answers a screenshot as { pngBase64 } (python-client 2.3).
export interface PngResult {
  pngBase64: string;
}

export interface NavigateToolResult {
  url: string;
  status?: number;
}

// count is the number of matches when the action ran. The action used match nth.
export interface LocatorActionResult {
  ok: true;
  count: number;
}

export interface LocatorQueryResult {
  count: number;
  visible?: boolean;
  checked?: boolean;
  box?: Box;
  text?: string;
  innerText?: string;
  value?: string;
  attribute?: string | null;
}

export interface LocatorEvaluateResult {
  ok: boolean;
  json?: unknown;
  error?: string;
}

// read_response_body and response_wait_outcome add text when asked.
export type ResponseBodyToolResult = CapturedBody & { text?: string };

export type ResponseWaitToolResult = ResponseWaitOutcome & { text?: string };

export interface WaitForUrlResult {
  url: string;
}

export interface WaitForFunctionResult {
  json: unknown;
}

export interface PageContentResult {
  url: string;
  html: string;
}
