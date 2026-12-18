// The seven env keys of team-sharing spec 3.1 step 5. The values come from the
// host's secret store; this file only reads and checks them.
import type { S3Settings } from "./storage/objectStore.ts";

export interface ServerConfig {
  databaseUrl: string;
  s3: S3Settings;
  publicUrl: string;
  setupToken: string;
}

export const SERVER_ENV_KEYS = [
  "DATABASE_URL",
  "S3_ENDPOINT",
  "S3_BUCKET",
  "S3_ACCESS_KEY_ID",
  "S3_SECRET_ACCESS_KEY",
  "PUBLIC_URL",
  "TEAM_SETUP_TOKEN",
] as const;
type ServerEnvKey = (typeof SERVER_ENV_KEYS)[number];

export class ConfigError extends Error {
  override name = "ConfigError";
}

export function loadServerConfig(env: Record<string, string | undefined>): ServerConfig {
  const missing = SERVER_ENV_KEYS.filter((key) => (env[key] ?? "").trim() === "");
  if (missing.length > 0) {
    throw new ConfigError(`team server: set ${missing.join(", ")} in the environment (see .env.example)`);
  }
  const read = (key: ServerEnvKey): string => env[key]!.trim();
  return {
    databaseUrl: read("DATABASE_URL"),
    s3: {
      endpoint: read("S3_ENDPOINT"),
      bucket: read("S3_BUCKET"),
      accessKeyId: read("S3_ACCESS_KEY_ID"),
      secretAccessKey: read("S3_SECRET_ACCESS_KEY"),
    },
    publicUrl: read("PUBLIC_URL"),
    setupToken: read("TEAM_SETUP_TOKEN"),
  };
}
