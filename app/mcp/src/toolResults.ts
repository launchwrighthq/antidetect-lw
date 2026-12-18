// The CallToolResult shapes every tool returns, the coded error a tool throws
// when the agent must read a stable code (agent-control spec 2.8), and the error
// of a wrong tool argument.

import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

export class ToolError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "ToolError";
    this.code = code;
  }
}

// A tool argument of the wrong type or value. It has no code property, so the
// MCP error text stays the bare message; the HTTP tool route answers it with 400.
export class ToolArgumentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ToolArgumentError";
  }
}

export function jsonResult(value: object): CallToolResult {
  return {
    content: [{ type: "text", text: JSON.stringify(value) }],
    structuredContent: value as Record<string, unknown>,
  };
}

// The JSON body of the HTTP tool route (python-client spec 2.3): the structured
// content of a JSON result, or { pngBase64 } for the image of a screenshot.
export function toolResultJson(result: CallToolResult): unknown {
  if (result.structuredContent !== undefined) return result.structuredContent;
  const first = result.content[0];
  if (first?.type === "image") return { pngBase64: first.data };
  throw new Error(`the tool result holds no JSON and no image: ${first?.type ?? "no content"}`);
}

// An error with a string code property reads "<code>: <message>", so the agent
// sees the code of a ToolError, a ProfileSelectionError or an engine error.
export function errorResult(err: unknown): CallToolResult {
  return { content: [{ type: "text", text: errorText(err) }], isError: true };
}

function errorText(err: unknown): string {
  if (!(err instanceof Error)) return String(err);
  const code: unknown = (err as { code?: unknown }).code;
  return typeof code === "string" && code !== "" ? `${code}: ${err.message}` : err.message;
}
