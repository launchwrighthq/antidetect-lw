// Test entry points over the container stack: a fresh database and bucket per
// test file, an in-process server, and replicas as separate processes.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import pg from "pg";
import type { ServerConfig } from "../../src/config.ts";
import { buildTeamServer, type TeamServer, type TeamServerOptions } from "../../src/app.ts";
import { createObjectStore } from "../../src/storage/objectStore.ts";
import {
  adminDatabaseUrl,
  s3Endpoint,
  stackSettings,
  TEST_S3_PASSWORD,
  TEST_S3_USER,
} from "./containers.ts";

const PACKAGE_ROOT = fileURLToPath(new URL("../../", import.meta.url));
const TSX = fileURLToPath(new URL("../../node_modules/.bin/tsx", import.meta.url));
const REPLICA_MAIN = fileURLToPath(new URL("./replicaMain.ts", import.meta.url));
const REPLICA_START_MS = 90_000;
const REPLICA_STOP_MS = 10_000;

export async function freshTeamConfig(): Promise<ServerConfig> {
  const stack = stackSettings();
  const suffix = randomBytes(6).toString("hex");
  const database = `team_${suffix}`;
  const admin = new pg.Client({ connectionString: adminDatabaseUrl(stack) });
  await admin.connect();
  try {
    await admin.query(`CREATE DATABASE ${database}`);
  } finally {
    await admin.end();
  }
  const config: ServerConfig = {
    databaseUrl: adminDatabaseUrl(stack, database),
    s3: {
      endpoint: s3Endpoint(stack),
      bucket: `team-${suffix}`,
      accessKeyId: TEST_S3_USER,
      secretAccessKey: TEST_S3_PASSWORD,
    },
    publicUrl: "http://127.0.0.1",
    setupToken: `setup-${randomBytes(16).toString("hex")}`,
  };
  await createObjectStore(config.s3).ensureBucket();
  return config;
}

export interface TestServer extends TeamServer {
  url: string;
}

export async function buildTestServer(config: ServerConfig, options: TeamServerOptions = {}): Promise<TestServer> {
  const server = await buildTeamServer(config, options);
  const url = await server.app.listen({ host: "127.0.0.1", port: 0 });
  return { ...server, url };
}

export function configEnv(config: ServerConfig): Record<string, string> {
  return {
    DATABASE_URL: config.databaseUrl,
    S3_ENDPOINT: config.s3.endpoint,
    S3_BUCKET: config.s3.bucket,
    S3_ACCESS_KEY_ID: config.s3.accessKeyId,
    S3_SECRET_ACCESS_KEY: config.s3.secretAccessKey,
    PUBLIC_URL: config.publicUrl,
    TEAM_SETUP_TOKEN: config.setupToken,
  };
}

export interface Replica {
  url: string;
  replicaId: string;
  stop(): Promise<void>;
}

export interface ReplicaOptions {
  schedulerIntervalMs?: number;
}

function startReplica(config: ServerConfig, options: ReplicaOptions): Promise<Replica> {
  const env: NodeJS.ProcessEnv = { ...process.env, ...configEnv(config) };
  if (options.schedulerIntervalMs !== undefined) env.TEAM_TEST_SCHEDULER_MS = String(options.schedulerIntervalMs);
  const child = spawn(TSX, [REPLICA_MAIN], { cwd: PACKAGE_ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));

  async function stop(): Promise<void> {
    if (child.exitCode !== null || child.signalCode !== null) return;
    child.kill("SIGTERM");
    const killTimer = setTimeout(() => child.kill("SIGKILL"), REPLICA_STOP_MS);
    await exited;
    clearTimeout(killTimer);
  }

  return new Promise<Replica>((resolve, reject) => {
    const timer = setTimeout(() => {
      void stop();
      reject(new Error(`replica did not start within ${REPLICA_START_MS} ms; output:\n${output}`));
    }, REPLICA_START_MS);
    child.stderr.on("data", (chunk: Buffer) => {
      output += chunk.toString();
    });
    child.stdout.on("data", (chunk: Buffer) => {
      output += chunk.toString();
      const match = /TEAM_REPLICA_READY (\d+) (\S+)/.exec(output);
      if (!match) return;
      clearTimeout(timer);
      resolve({ url: `http://127.0.0.1:${match[1]}`, replicaId: match[2]!, stop });
    });
    child.once("exit", (code, signal) => {
      clearTimeout(timer);
      reject(new Error(`replica exited (code ${code}, signal ${signal}) before it was ready; output:\n${output}`));
    });
  });
}

export async function startReplicas(config: ServerConfig, count: number, options: ReplicaOptions = {}): Promise<Replica[]> {
  const started = await Promise.allSettled(Array.from({ length: count }, () => startReplica(config, options)));
  const replicas = started.flatMap((result) => (result.status === "fulfilled" ? [result.value] : []));
  const failed = started.find((result) => result.status === "rejected");
  if (failed) {
    await Promise.all(replicas.map((replica) => replica.stop()));
    throw (failed as PromiseRejectedResult).reason;
  }
  return replicas;
}
