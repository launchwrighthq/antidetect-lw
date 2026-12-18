// Build the low-level MCP server. It lists exactly the contract tools and routes
// each tools/call through one ToolDispatcher over the injected resolver. The
// low-level Server takes the JSON Schema inputs from the contract as they are, so
// the tool list the agent sees matches mcpTools.ts byte for byte (spec 2.7).

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type ServerResult,
  type Tool,
} from "@modelcontextprotocol/sdk/types.js";
import { mcpTools } from "@antidetect/contracts";
import { createToolDispatcher, type ToolDispatcher } from "./toolDispatcher.ts";
import type { ControllerResolver } from "./engineController.ts";

export const MCP_SERVER_NAME = "antidetect-lw-mcp";
export const MCP_SERVER_VERSION = "0.0.0";

// The contract tool shape is the MCP Tool shape; a JSON Schema value widens to
// unknown in the contract, so the cast carries the data without a copy.
const toolList = mcpTools as unknown as Tool[];

export function createMcpServer(resolver: ControllerResolver): Server {
  return mcpServerOn(createToolDispatcher(resolver));
}

// The HTTP listener builds one Server per request over one dispatcher, so the
// per-profile queue spans every request. The core passes the dispatcher that
// its HTTP tool route shares.
export function mcpServerOn(dispatcher: ToolDispatcher): Server {
  const server = new Server(
    { name: MCP_SERVER_NAME, version: MCP_SERVER_VERSION },
    { capabilities: { tools: {} } },
  );
  server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: toolList }));
  server.setRequestHandler(
    CallToolRequestSchema,
    async (request): Promise<ServerResult> =>
      dispatcher.call(request.params.name, request.params.arguments ?? {}),
  );
  return server;
}
