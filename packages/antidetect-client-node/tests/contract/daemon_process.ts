// The core daemon on the fake engine for the contract suite: the one at
// ANTIDETECT_CLIENT_DAEMON_URL, or one started with pnpm in a temporary data folder, as
// packages/antidetect-client-python/tests/contract/daemon_process.py does.

import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const REPO_ROOT = fileURLToPath(new URL("../../../../", import.meta.url));
const DAEMON_URL_ENV = "ANTIDETECT_CLIENT_DAEMON_URL";
const START_TIMEOUT_MS = 90000;
const STOP_TIMEOUT_MS = 15000;
const READY_LINE = /core service on (http:\/\/\S+)/;
// Variables that would point the daemon at the user's data, a real engine or a display.
const DROPPED_PREFIX = "ANTIDETECT_";
const DROPPED_NAMES = new Set(["DISPLAY", "WAYLAND_DISPLAY", "DBUS_SESSION_BUS_ADDRESS"]);

export interface DaemonTarget {
  url: string;
  deviceId: string;
  /** The daemon's data folder, or null for a daemon that ANTIDETECT_CLIENT_DAEMON_URL names. */
  dataDir: string | null;
  stop(): Promise<void>;
}

export async function daemonTarget(): Promise<DaemonTarget> {
  const named = process.env[DAEMON_URL_ENV];
  if (named) return { url: named, deviceId: await desktopDevice(named), dataDir: null, stop: async () => {} };
  const workdir = mkdtempSync(join(tmpdir(), "antidetect-lw-node-daemon-"));
  const daemon = startDaemon(workdir);
  try {
    const url = await readyUrl(daemon.child);
    return { url, deviceId: await desktopDevice(url), dataDir: join(workdir, "data"), stop: () => daemon.stop() };
  } catch (error) {
    await daemon.stop();
    throw error;
  }
}

/** The JSON body of GET url. okStatuses lists the statuses beside 2xx that carry a body to read. */
async function getJson(url: string, okStatuses: readonly number[] = []): Promise<unknown> {
  const response = await fetch(url, { signal: AbortSignal.timeout(30000) });
  if (!response.ok && !okStatuses.includes(response.status)) throw new Error(`GET ${url} answered ${response.status}: ${await response.text()}`);
  return response.json();
}

async function desktopDevice(url: string): Promise<string> {
  // The health route answers 503 degraded on the fake engine.
  const health = (await getJson(`${url}/api/health`, [503])) as { engine?: string };
  if (health.engine !== "fake") throw new Error(`the daemon at ${url} runs the ${health.engine} engine, not fake`);
  const devices = (await getJson(`${url}/api/devices`)) as Array<{ id: string; formFactor?: string }>;
  const desktop = devices.find((device) => device.formFactor === "desktop");
  if (desktop === undefined) throw new Error(`the daemon at ${url} lists no desktop device`);
  return desktop.id;
}

function daemonEnv(workdir: string): NodeJS.ProcessEnv {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith(DROPPED_PREFIX) && !DROPPED_NAMES.has(key)));
  return {
    ...env,
    ANTIDETECT_DATA_DIR: join(workdir, "data"),
    ANTIDETECT_PORT: "0",
    ANTIDETECT_EXIT_IP_URL: "",
    ANTIDETECT_GEO_URL: "",
    XDG_DATA_HOME: join(workdir, "xdg-data"),
  };
}

function startDaemon(workdir: string): { child: ChildProcess; stop: () => Promise<void> } {
  if (!existsSync(join(REPO_ROOT, "node_modules"))) throw new Error(`run pnpm install in ${REPO_ROOT} before the daemon contract run`);
  // A process group of its own, so the stop reaches tsx and the core below pnpm.
  const child = spawn("pnpm", ["--filter", "@antidetect/core", "start"], {
    cwd: REPO_ROOT,
    env: daemonEnv(workdir),
    stdio: ["ignore", "pipe", "pipe"],
    detached: true,
  });
  const stop = async (): Promise<void> => {
    await stopGroup(child);
    rmSync(workdir, { recursive: true, force: true });
  };
  return { child, stop };
}

function readyUrl(child: ChildProcess): Promise<string> {
  const output: string[] = [];
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`the daemon did not start within ${START_TIMEOUT_MS} ms:\n${output.join("\n")}`)), START_TIMEOUT_MS);
    for (const stream of [child.stdout, child.stderr]) {
      createInterface({ input: stream! }).on("line", (line) => {
        output.push(line);
        const match = READY_LINE.exec(line);
        if (match === null) return;
        clearTimeout(timer);
        resolve(match[1]!);
      });
    }
    child.once("error", (error) => {
      clearTimeout(timer);
      reject(new Error(`pnpm did not start: ${error.message}`, { cause: error }));
    });
    child.once("exit", (code, signal) => {
      clearTimeout(timer);
      reject(new Error(`the daemon exited with ${code ?? signal} before it was ready:\n${output.join("\n")}`));
    });
  });
}

async function stopGroup(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null || child.pid === undefined) return;
  const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
  process.kill(-child.pid, "SIGTERM");
  const timer = setTimeout(() => process.kill(-child.pid!, "SIGKILL"), STOP_TIMEOUT_MS);
  await exited;
  clearTimeout(timer);
}
