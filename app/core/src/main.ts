// The daemon entry point (spec section 2.6). It resolves the config from the
// environment, builds the core service and starts it. The shell launches this and
// points the UI at the bound HTTP address (ANTIDETECT_CORE_URL in app/shell). The
// data directory holds the app and device databases and every user-data-dir.
//
//   ANTIDETECT_DATA_DIR=~/.antidetect-lw tsx src/main.ts

import { homedir } from "node:os";
import { buildCoreService } from "./buildCore.ts";
import { mcpEnabledFromEnv, resolveConfig } from "./config.ts";
import { resolveDataDir } from "./dataFolderResolve.ts";

async function readConfig() {
  const dataDir = await resolveDataDir(homedir(), process.env.ANTIDETECT_DATA_DIR, (line) => {
    process.stdout.write(`${line}\n`);
  });
  const portText = process.env.ANTIDETECT_PORT;
  const mcpPortText = process.env.ANTIDETECT_MCP_PORT;
  return resolveConfig({
    dataDir,
    // The bind host. Unset keeps 127.0.0.1; the server container sets 0.0.0.0 so
    // worker containers reach the daemon by service name (server-no-gpu spec 2.5).
    host: process.env.ANTIDETECT_HOST,
    port: portText ? Number(portText) : undefined,
    engineDir: process.env.ANTIDETECT_ENGINE_DIR,
    enginePath: process.env.ANTIDETECT_ENGINE_PATH,
    engineArgs: (process.env.ANTIDETECT_ENGINE_ARGS ?? "").split(/\s+/).filter((arg) => arg.length > 0),
    deviceDbPath: process.env.ANTIDETECT_DEVICE_DB,
    fontStoreDir: process.env.ANTIDETECT_FONT_STORE,
    uiDir: process.env.ANTIDETECT_UI_DIR,
    mcp: {
      enabled: mcpEnabledFromEnv(process.env.ANTIDETECT_MCP_ENABLED),
      port: mcpPortText ? Number(mcpPortText) : undefined,
    },
    exitIpEchoUrl: process.env.ANTIDETECT_EXIT_IP_URL,
    geoBaseUrl: process.env.ANTIDETECT_GEO_URL,
    torSocksEndpoint: process.env.ANTIDETECT_TOR_SOCKS,
  });
}

async function main(): Promise<void> {
  const service = await buildCoreService(await readConfig());
  const addresses = await service.start();
  process.stdout.write(`core service on http://${addresses.http.host}:${addresses.http.port}\n`);
  if (addresses.mcp) {
    process.stdout.write(`mcp server on http://${addresses.mcp.host}:${addresses.mcp.port}\n`);
  }

  const shutdown = (signal: string): void => {
    process.stdout.write(`\n${signal}: stopping core service\n`);
    service
      .stop()
      .then(() => process.exit(0))
      .catch((err: unknown) => {
        process.stderr.write(`stop failed: ${err instanceof Error ? err.message : String(err)}\n`);
        process.exit(1);
      });
  };
  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

main().catch((err: unknown) => {
  process.stderr.write(`core service failed: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exitCode = 1;
});
