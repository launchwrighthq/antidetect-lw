// The PostgreSQL 16 and MinIO containers of one test stack. Each task of the
// spec runs its own stack name and ports (TEAM_TEST_STACK, TEAM_TEST_PG_PORT,
// TEAM_TEST_S3_PORT), so parallel runs never share a container.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import pg from "pg";

const run = promisify(execFile);

// Test-only credentials of throwaway containers that listen on 127.0.0.1.
export const TEST_PG_USER = "team";
export const TEST_PG_PASSWORD = "team-test-only";
export const TEST_S3_USER = "teamtest";
export const TEST_S3_PASSWORD = "teamtest-only-secret";

export interface StackSettings {
  name: string;
  pgPort: number;
  s3Port: number;
  pgImage: string;
  s3Image: string;
}

export function stackSettings(env: NodeJS.ProcessEnv = process.env): StackSettings {
  return {
    name: env.TEAM_TEST_STACK ?? "antidetect-team-test",
    pgPort: Number(env.TEAM_TEST_PG_PORT ?? 5100),
    s3Port: Number(env.TEAM_TEST_S3_PORT ?? 5101),
    pgImage: env.TEAM_TEST_PG_IMAGE ?? "postgres:16-alpine",
    s3Image: env.TEAM_TEST_S3_IMAGE ?? "pgsty/minio:RELEASE.2026-08-04T00-00-00Z",
  };
}

export function adminDatabaseUrl(stack: StackSettings, database = "postgres"): string {
  return `postgres://${TEST_PG_USER}:${TEST_PG_PASSWORD}@127.0.0.1:${stack.pgPort}/${database}`;
}

export function s3Endpoint(stack: StackSettings): string {
  return `http://127.0.0.1:${stack.s3Port}`;
}

async function docker(args: string[]): Promise<string> {
  try {
    const { stdout } = await run("docker", args, { maxBuffer: 4 * 1024 * 1024 });
    return stdout.trim();
  } catch (error) {
    const err = error as NodeJS.ErrnoException & { stderr?: string };
    if (err.code === "ENOENT") {
      throw new Error("team-server tests need docker on PATH: they start PostgreSQL 16 and MinIO containers");
    }
    throw new Error(`docker ${args.slice(0, 2).join(" ")} failed: ${err.stderr ?? err.message}`, { cause: error });
  }
}

export async function removeContainers(stack: StackSettings): Promise<void> {
  const names = [`${stack.name}-pg`, `${stack.name}-minio`];
  const existing = (await docker(["ps", "-a", "--format", "{{.Names}}"])).split("\n");
  const present = names.filter((name) => existing.includes(name));
  if (present.length > 0) await docker(["rm", "-f", "-v", ...present]);
}

async function waitFor(what: string, timeoutMs: number, check: () => Promise<boolean>): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown = null;
  while (Date.now() < deadline) {
    try {
      if (await check()) return;
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`${what} was not ready after ${timeoutMs} ms`, { cause: lastError });
}

async function pgReady(stack: StackSettings): Promise<boolean> {
  const client = new pg.Client({ connectionString: adminDatabaseUrl(stack) });
  await client.connect();
  try {
    await client.query("SELECT 1");
    return true;
  } finally {
    await client.end();
  }
}

async function minioReady(stack: StackSettings): Promise<boolean> {
  const answer = await fetch(`${s3Endpoint(stack)}/minio/health/ready`);
  return answer.status === 200;
}

export async function startContainers(stack: StackSettings): Promise<void> {
  await removeContainers(stack);
  await docker([
    "run", "-d", "--name", `${stack.name}-pg`,
    "-p", `127.0.0.1:${stack.pgPort}:5432`,
    "-e", `POSTGRES_USER=${TEST_PG_USER}`, "-e", `POSTGRES_PASSWORD=${TEST_PG_PASSWORD}`,
    "--tmpfs", "/var/lib/postgresql/data",
    stack.pgImage, "-c", "fsync=off", "-c", "max_connections=300",
  ]);
  await docker([
    "run", "-d", "--name", `${stack.name}-minio`,
    "-p", `127.0.0.1:${stack.s3Port}:9000`,
    "-e", `MINIO_ROOT_USER=${TEST_S3_USER}`, "-e", `MINIO_ROOT_PASSWORD=${TEST_S3_PASSWORD}`,
    "--tmpfs", "/data",
    stack.s3Image, "server", "/data",
  ]);
  await waitFor(`PostgreSQL ${stack.name}-pg on 127.0.0.1:${stack.pgPort}`, 120_000, () => pgReady(stack));
  await waitFor(`MinIO ${stack.name}-minio on 127.0.0.1:${stack.s3Port}`, 120_000, () => minioReady(stack));
}
