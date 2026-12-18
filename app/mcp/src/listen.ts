// Bind the MCP server to a local address. The core service reads the listen
// address and the off state from Settings (spec 3.1). The server is off by
// default; when on it listens on 127.0.0.1 over the Streamable HTTP transport.
// Each call owns its HTTP server, so no state lives at module scope.

import http from "node:http";
import type { AddressInfo } from "node:net";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { isLocalHost, isLoopbackBind } from "@antidetect/contracts";
import { mcpServerOn } from "./server.ts";
import { createToolDispatcher, type ToolDispatcher } from "./toolDispatcher.ts";
import type { ControllerResolver } from "./engineController.ts";

export const DEFAULT_MCP_HOST = "127.0.0.1";
export const DEFAULT_MCP_PORT = 8787;

export interface McpServerOptions {
  enabled?: boolean;
  host?: string;
  port?: number;
  // The team gate (team-sharing spec 2.4 step 7): null answers 401 before the
  // request reaches a tool. Absent, every request passes, as with no team.
  authorize?: McpAuthorize;
}

// Serves one admitted request as its caller, so each tool acts with that
// caller's team role and groups.
export type McpRunAs = (serve: () => Promise<void>) => Promise<void>;
export type McpAuthorize = (authorization: string | undefined, remoteAddress: string) => Promise<McpRunAs | null>;

export interface McpListenAddress {
  host: string;
  port: number;
}

export interface McpServerHandle {
  enabled: boolean;
  address: McpListenAddress | null;
  close(): Promise<void>;
}

// The injectable the core service holds (spec 2.6). The integrator builds one
// over the dispatcher that the HTTP tool route shares, and puts it in
// CoreServiceDependencies. The service calls start with the Settings address.
export interface McpServer {
  start(options?: McpServerOptions): Promise<McpServerHandle>;
}

export function createMcpServerHost(dispatcher: ToolDispatcher): McpServer {
  return { start: (options) => serveDispatcher(dispatcher, options) };
}

export function startMcpServer(resolver: ControllerResolver, options: McpServerOptions = {}): Promise<McpServerHandle> {
  return serveDispatcher(createToolDispatcher(resolver), options);
}

async function serveDispatcher(dispatcher: ToolDispatcher, options: McpServerOptions = {}): Promise<McpServerHandle> {
  if (!(options.enabled ?? false)) {
    return { enabled: false, address: null, close: async () => {} };
  }
  const host = options.host ?? DEFAULT_MCP_HOST;
  const port = options.port ?? DEFAULT_MCP_PORT;
  const authorize = options.authorize;
  const checkHost = isLoopbackBind(host);
  const httpServer = http.createServer((req, res) => {
    if (checkHost && !isLocalHost(req.headers.host, undefined)) {
      refuseForeignHost(res);
      return;
    }
    authorizedServe(dispatcher, authorize, req, res).catch((err: unknown) => {
      process.stderr.write(`mcp request failed: ${errorText(err)}\n`);
      if (!res.headersSent) {
        res.statusCode = 500;
        res.end();
      }
    });
  });
  await listen(httpServer, host, port);
  const bound = httpServer.address() as AddressInfo;
  return {
    enabled: true,
    address: { host, port: bound.port },
    close: async () => {
      httpServer.closeAllConnections();
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    },
  };
}

// A DNS-rebinding page reaches the port under its own host name (cookie spec A4).
// The name only: a loopback client on any port keeps working.
function refuseForeignHost(res: http.ServerResponse): void {
  res.statusCode = 403;
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify({ code: "forbidden_host", message: "this MCP address answers only the Host name 127.0.0.1, localhost or [::1]" }));
}

async function authorizedServe(
  dispatcher: ToolDispatcher,
  authorize: McpAuthorize | undefined,
  req: http.IncomingMessage,
  res: http.ServerResponse,
): Promise<void> {
  if (!authorize) return serveRequest(dispatcher, req, res);
  const runAs = await authorize(req.headers.authorization, req.socket.remoteAddress ?? "");
  if (!runAs) {
    res.statusCode = 401;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ code: "unauthorized", message: "this MCP address needs an agent token: Authorization: Bearer avp_..." }));
    return;
  }
  await runAs(() => serveRequest(dispatcher, req, res));
}

// SDK 1.32 refuses a second request on a stateless transport ("Stateless
// transport cannot be reused across requests"), so each request gets its own.
async function serveRequest(
  dispatcher: ToolDispatcher,
  req: http.IncomingMessage,
  res: http.ServerResponse,
): Promise<void> {
  const server = mcpServerOn(dispatcher);
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  res.on("close", () => {
    server.close().catch((err: unknown) => {
      process.stderr.write(`mcp request close failed: ${errorText(err)}\n`);
    });
  });
  await server.connect(transport);
  await transport.handleRequest(req, res);
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function listen(httpServer: http.Server, host: string, port: number): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    httpServer.once("error", reject);
    httpServer.listen(port, host, () => {
      httpServer.removeListener("error", reject);
      resolve();
    });
  });
}
