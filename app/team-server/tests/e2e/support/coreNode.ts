// One real core for the two-core tests: buildCoreService over its own temp
// data folder, the reference fake engine, HTTP on 127.0.0.1 port 0, MCP off,
// and no live proxy check. Both cores seed the same device row, so a team
// profile finds its device on either machine.
import { mkdir, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { sampleDesktopConfig } from "@antidetect/fake-engine";
import { buildCoreService, resolveConfig, type CoreService } from "@antidetect/core";
import { jsonClient, type JsonClient } from "./http.ts";

export const TEST_DEVICE_ID = "dev-desktop";

const requireHere = createRequire(import.meta.url);

export interface CoreNode {
  readonly name: string;
  readonly dataDir: string;
  readonly api: JsonClient;
  userDataDir(profileId: string): string;
  stop(): Promise<void>;
}

function seedDevice(deviceDbPath: string): void {
  const schemaPath = requireHere.resolve("@antidetect/contracts/db/device-schema.sql");
  const config = sampleDesktopConfig();
  const db = new DatabaseSync(deviceDbPath);
  try {
    db.exec(readFileSync(schemaPath, "utf8"));
    db.prepare(
      `INSERT OR REPLACE INTO device_profiles
       (id, device_class, os, chrome_version, valid_version_min, valid_version_max, source, collected_at, config_json, needs_version_bump)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
    ).run(
      TEST_DEVICE_ID,
      "windows-laptop",
      "Windows 11",
      config.chromeVersion,
      "141.0.0.0", // publish-audit: allow a Chrome version, not an address
      "141.9999.0.0",
      "generator",
      new Date().toISOString(),
      JSON.stringify(config),
    );
  } finally {
    db.close();
  }
}

export async function startCoreNode(name: string, dataDir: string): Promise<CoreNode> {
  await mkdir(dataDir, { recursive: true });
  const deviceDbPath = join(dataDir, "devices.db");
  seedDevice(deviceDbPath);
  const service: CoreService = await buildCoreService(
    resolveConfig({
      dataDir,
      deviceDbPath,
      port: 0,
      mcp: { enabled: false },
      exitIpEchoUrl: "",
      geoBaseUrl: "",
    }),
  );
  const addresses = await service.start();
  let stopped = false;
  return {
    name,
    dataDir,
    api: jsonClient(`http://${addresses.http.host}:${addresses.http.port}`),
    // SqliteProfileStore keeps each user-data-dir at <dataRoot>/user-data/<id>.
    userDataDir: (profileId) => join(dataDir, "user-data", profileId),
    async stop() {
      if (stopped) return;
      stopped = true;
      await service.stop();
    },
  };
}

export async function removeDataDir(dataDir: string): Promise<void> {
  await rm(dataDir, { recursive: true, force: true });
}
