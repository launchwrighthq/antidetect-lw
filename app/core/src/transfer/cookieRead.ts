// The plaintext cookie read of a stopped profile (profile-backup-transfer spec
// 2.6, D5). The core never opens the Cookies SQLite (cookie-import-export D1):
// it copies Local State and the cookie files, each at its own path, into a
// private temp folder, runs a headless engine there with no proxy and no page,
// and asks getCookies. The copy decrypts because it runs as the same OS user.
// The profile folder stays untouched.

import { copyFile, mkdtemp, mkdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Cookie, DeviceConfig } from "@antidetect/contracts";
import type { EngineHost, EngineProcess } from "@antidetect/engine-host";
import type { BrowserProfile } from "@antidetect/profiles";
import { prepareSocketPath, type SocketHost } from "../socketFolder.ts";

export interface CookieReadDeps {
  engineHost: EngineHost;
  socketHost?: SocketHost;
  // The binary of the engine that reads the copy; absent runs the fake engine.
  enginePath?: string;
  automationEndpoint?: boolean;
}

// Chromium on Windows keeps the jar under Network/; Linux and macOS keep it in Default/.
const COOKIE_JARS = ["Default/Cookies", "Default/Network/Cookies"];
const JAR_SIBLINGS = ["", "-journal", "-wal", "-shm"];
const COOKIE_FILES = COOKIE_JARS.flatMap((jar) => JAR_SIBLINGS.map((suffix) => `${jar}${suffix}`));
const LOCAL_STATE = "Local State";

async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

async function copyPresent(from: string, to: string, relative: readonly string[]): Promise<void> {
  for (const path of relative) {
    const source = join(from, path);
    if (!(await isFile(source))) continue;
    const target = join(to, path);
    await mkdir(join(target, ".."), { recursive: true, mode: 0o700 });
    await copyFile(source, target);
  }
}

type ReadProfile = Pick<BrowserProfile, "id" | "name" | "userDataDir">;

// The cookie reads in flight of one core. A core stop closes each hidden engine
// and waits for the removal of its copy, so neither outlives the core.
export class CookieReads {
  private stopped = false;
  private readonly live = new Set<LiveRead>();

  async read(deps: CookieReadDeps, profile: ReadProfile, deviceConfig: DeviceConfig): Promise<Cookie[]> {
    if (this.stopped) throw new Error(`the core is stopping; the cookies of profile ${profile.id} are not read`);
    const live = new LiveRead();
    this.live.add(live);
    try {
      return await readStoppedProfileCookies(deps, profile, deviceConfig, live);
    } finally {
      this.live.delete(live);
      live.end();
    }
  }

  async stop(): Promise<void> {
    this.stopped = true;
    await Promise.all([...this.live].map((live) => live.abort()));
  }
}

class LiveRead {
  private engine: EngineProcess | null = null;
  private closing: Promise<void> | null = null;
  private aborted = false;
  private finish: () => void = () => {};
  private readonly ended = new Promise<void>((resolve) => (this.finish = resolve));

  // A stop during the launch throws here, and the read's finally closes the engine.
  attach(engine: EngineProcess): void {
    this.engine = engine;
    if (this.aborted) throw new Error("the core stopped during the launch of the cookie read engine");
  }

  close(): Promise<void> {
    if (this.engine === null) return Promise.resolve();
    this.closing ??= this.engine.close();
    return this.closing;
  }

  // The read awaits the same close, so a close error reaches the read's caller.
  async abort(): Promise<void> {
    this.aborted = true;
    await Promise.allSettled([this.close()]);
    await this.ended;
  }

  end(): void {
    this.finish();
  }
}

export async function readStoppedProfileCookies(
  deps: CookieReadDeps,
  profile: ReadProfile,
  deviceConfig: DeviceConfig,
  live: LiveRead = new LiveRead(),
): Promise<Cookie[]> {
  const jars = await Promise.all(COOKIE_JARS.map((jar) => isFile(join(profile.userDataDir, jar))));
  if (!jars.includes(true)) return [];
  const folder = await mkdtemp(join(tmpdir(), "antidetect-cookie-read-"));
  try {
    await copyPresent(profile.userDataDir, folder, [LOCAL_STATE, ...COOKIE_FILES]);
    const engine = await deps.engineHost.launch({
      ...(deps.enginePath ? { enginePath: deps.enginePath } : {}),
      ...(deps.automationEndpoint === undefined ? {} : { automationEndpoint: deps.automationEndpoint }),
      deviceConfig,
      proxy: null,
      userDataDir: folder,
      socketPath: await prepareSocketPath(deps.socketHost),
      googleServices: false,
      hideExtensions: true,
      window: { title: profile.name, color: "#000000", size: null, linuxClass: null },
      headless: true,
    });
    try {
      live.attach(engine);
      const { cookies } = await engine.client.call("getCookies", {});
      return cookies;
    } finally {
      await live.close();
    }
  } catch (error) {
    throw new Error(`reading the cookies of profile ${profile.id} failed: ${error instanceof Error ? error.message : String(error)}`, {
      cause: error,
    });
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}
