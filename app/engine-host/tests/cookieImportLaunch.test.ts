import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { CookieImportHandoff } from "@antidetect/contracts";
import { sampleDesktopConfig } from "@antidetect/fake-engine";
import { createEngineHost, type EngineLaunchOptions, type EngineProcess } from "../src/engineHost.ts";
import type { EngineCommand } from "../src/engineCommand.ts";
import type { EngineExit, ProcessSpawner } from "../src/processSpawner.ts";

// The host passes a pending cookie import to the engine and hands back the
// launch answer (cookie-import-export spec 2.5, R10).
const HANDOFF: CookieImportHandoff = {
  mode: "replace",
  cookies: [
    { name: "sid", value: "imported", domain: "example.com", httpOnly: true, secure: true, expires: 2_000_000_000 },
    { name: "bad", value: "x", url: "ftp://example.com/" },
  ],
};

describe("EngineHost with a pending cookie import", () => {
  let dir: string | undefined;
  let proc: EngineProcess | undefined;

  afterEach(async () => {
    if (proc) await proc.close();
    proc = undefined;
    if (dir) await rm(dir, { recursive: true, force: true });
    dir = undefined;
  });

  async function options(): Promise<EngineLaunchOptions> {
    dir = await mkdtemp(join(tmpdir(), "antidetect-cookie-launch-"));
    const cookieImportPath = join(dir, "cookie-import.json");
    await writeFile(cookieImportPath, JSON.stringify(HANDOFF), { mode: 0o600 });
    return {
      deviceConfig: sampleDesktopConfig(),
      proxy: null,
      userDataDir: join(dir, "profile"),
      socketPath: join(dir, "engine.sock"),
      googleServices: true,
      hideExtensions: false,
      window: { title: "test", color: "#2563EB", size: null, linuxClass: null },
      cookieImportPath,
    };
  }

  it("gives the fake engine the file and answers its cookieImport", { timeout: 25_000 }, async () => {
    const launchOptions = await options();
    proc = await createEngineHost({ startupTimeoutMs: 20_000 }).launch(launchOptions);
    expect(proc.cookieImport).toEqual([
      { name: "sid", domain: "example.com", path: "/", ok: true },
      { name: "bad", domain: "", path: "/", ok: false, reason: "EXCLUDE_NONCOOKIEABLE_SCHEME" },
    ]);
    expect(existsSync(launchOptions.cookieImportPath ?? "")).toBe(false);
    const { cookies } = await proc.client.call("getCookies", { urls: ["https://example.com/"] });
    expect(cookies.map((cookie) => cookie.value)).toEqual(["imported"]);
  });

  it("has no cookieImport for an engine with no automation endpoint", async () => {
    const launchOptions = await options();
    let finish: (exit: EngineExit) => void = () => {};
    const exited = new Promise<EngineExit>((resolve) => (finish = resolve));
    const spawned: EngineCommand[] = [];
    const spawner: ProcessSpawner = {
      spawn(command) {
        spawned.push(command);
        return { pid: 4444, exited, kill: () => finish({ code: null, signal: "SIGTERM" }) };
      },
    };
    proc = await createEngineHost({ spawner, endpointGraceMs: 100 }).launch({ ...launchOptions, enginePath: "/opt/engine/chrome" });
    expect(spawned[0]?.args).toContain(`--antidetect-cookie-import=${launchOptions.cookieImportPath}`);
    expect(proc.cookieImport).toBeUndefined();
    expect(existsSync(launchOptions.cookieImportPath ?? "")).toBe(true);
  });
});
