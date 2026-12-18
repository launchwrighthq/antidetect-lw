// Start the cached core on a free port with the cached engine, and stop it when the client closes
// (public-open-source spec 2.7). The Python client launcher.py does the same.

import { spawn, type ChildProcess } from "node:child_process";
import { closeSync, mkdirSync, openSync, readFileSync } from "node:fs";
import { createServer } from "node:net";
import { dirname, join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { Client } from "./client.ts";
import { AntidetectError } from "./errors.ts";
import { CORE_MANIFEST, install, type Installation } from "./installer.ts";
import { isRecord } from "./values.ts";

const STOP_GRACE_MS = 10_000;
const POLL_MS = 200;
const LOG_TAIL_BYTES = 2000;

export interface LaunchOptions {
  /** The files of install(). Absent, launch calls install() first. */
  installation?: Installation;
  /** ANTIDETECT_DATA_DIR of the core. Absent, the core uses its default. */
  dataDir?: string;
  /** More variables for the core. */
  env?: Record<string, string>;
  timeoutMs?: number;
}

/** A Client of a core that launch started. close() also stops that core. */
export class LaunchedClient extends Client {
  readonly baseUrl: string;
  readonly process: ChildProcess;
  readonly log: string;

  constructor(baseUrl: string, child: ChildProcess, log: string, timeoutMs: number) {
    super({ baseUrl, timeoutMs });
    this.baseUrl = baseUrl;
    this.process = child;
    this.log = log;
  }

  override async close(): Promise<void> {
    try {
      await super.close();
    } finally {
      await stop(this.process);
    }
  }
}

/** Start the core of the installation and return a client once GET /api/health answers ok. */
export async function launch(options: LaunchOptions = {}): Promise<LaunchedClient> {
  const installation = options.installation ?? (await install());
  const timeoutMs = options.timeoutMs ?? 60_000;
  const { command, cwd, env: bundleEnv } = coreCommand(installation.core);
  const port = await freePort();
  const env: Record<string, string | undefined> = {
    ...process.env,
    ...bundleEnv,
    ...options.env,
    ANTIDETECT_PORT: String(port),
    ANTIDETECT_ENGINE_PATH: installation.engine,
    ANTIDETECT_FONT_STORE: installation.fonts,
  };
  if (options.dataDir !== undefined) env.ANTIDETECT_DATA_DIR = resolve(options.dataDir);
  const logs = join(dirname(dirname(installation.core)), "logs");
  mkdirSync(logs, { recursive: true });
  const log = join(logs, `core-${port}.log`);
  const fd = openSync(log, "a");
  let child: ChildProcess;
  try {
    child = spawn(command[0]!, command.slice(1), { cwd, env, stdio: ["ignore", fd, fd] });
  } finally {
    closeSync(fd);
  }
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    await waitHealthy(baseUrl, child, log, timeoutMs);
  } catch (error) {
    await stop(child);
    throw error;
  }
  return new LaunchedClient(baseUrl, child, log, timeoutMs);
}

/** bundle.json of tools/build-core-bundle.sh: "runtime", "cwd" and each "env" value are paths
 * under the bundle root, and "args" are relative to "cwd". */
function coreCommand(core: string): { command: string[]; cwd: string; env: Record<string, string> } {
  const manifestPath = join(core, CORE_MANIFEST);
  let manifest: unknown;
  try {
    manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  } catch (error) {
    throw new AntidetectError("bad_release", `${manifestPath} is not a core manifest: ${String(error)}`, null, { cause: error });
  }
  const isText = (value: unknown): value is string => typeof value === "string";
  const args = isRecord(manifest) ? manifest.args : undefined;
  const env = isRecord(manifest) && manifest.env !== undefined ? manifest.env : {};
  if (!isRecord(manifest) || !isText(manifest.runtime) || !Array.isArray(args) || !args.every(isText)
    || !isRecord(env) || !Object.values(env).every(isText)) {
    throw new AntidetectError("bad_release", `${manifestPath} needs a "runtime" path, an "args" list and string "env" values`);
  }
  return {
    command: [join(core, manifest.runtime), ...args],
    cwd: join(core, isText(manifest.cwd) ? manifest.cwd : "."),
    env: Object.fromEntries(Object.entries(env).map(([key, value]) => [key, join(core, value as string)])),
  };
}

async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((done, fail) => probe.once("error", fail).listen(0, "127.0.0.1", done));
  const address = probe.address();
  await new Promise<void>((done) => probe.close(() => done()));
  if (address === null || typeof address === "string") throw new AntidetectError("internal", "the port probe has no TCP address");
  return address.port;
}

async function waitHealthy(baseUrl: string, child: ChildProcess, log: string, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  const spawned: { error: Error | null } = { error: null };
  child.once("error", (error) => (spawned.error = error));
  let last = "no answer";
  while (Date.now() < deadline) {
    if (spawned.error !== null) {
      throw new AntidetectError("core_exited", `the core did not start: ${spawned.error.message}`, null, { cause: spawned.error });
    }
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new AntidetectError("core_exited", `the core exited with code ${child.exitCode ?? child.signalCode} before it was healthy; ${log} ends with: ${tail(log)}`);
    }
    try {
      const response = await fetch(`${baseUrl}/api/health`, { signal: AbortSignal.timeout(2000) });
      const text = await response.text();
      last = `HTTP ${response.status} ${text.slice(0, 200)}`;
      const body: unknown = response.status === 200 ? JSON.parse(text) : null;
      if (isRecord(body) && body.status === "ok") return;
    } catch (error) {
      last = error instanceof Error ? error.message : String(error);
    }
    await sleep(POLL_MS);
  }
  throw new AntidetectError("core_unhealthy", `${baseUrl}/api/health was not ok in ${timeoutMs} ms (last: ${last}); ${log} ends with: ${tail(log)}`);
}

function tail(log: string): string {
  const text = readFileSync(log).subarray(-LOG_TAIL_BYTES).toString("utf8").trim();
  return text === "" ? "(empty)" : text;
}

async function stop(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null || child.pid === undefined) return;
  await new Promise<void>((done) => {
    const timer = setTimeout(() => child.kill("SIGKILL"), STOP_GRACE_MS);
    child.once("exit", () => {
      clearTimeout(timer);
      done();
    });
    child.kill("SIGTERM");
  });
}
