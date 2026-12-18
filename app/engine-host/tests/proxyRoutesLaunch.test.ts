import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { sampleDesktopConfig } from "@antidetect/fake-engine";
import { createEngineHost, type EngineLaunchOptions } from "../src/engineHost.ts";
import type { EngineCommand } from "../src/engineCommand.ts";
import type { ProcessSpawner } from "../src/processSpawner.ts";

// Both engines get the route table file of a launch, and a headless launch gets
// none (tab-and-domain-proxy spec 2.4, 2.7).
describe("EngineHost with a proxy routes file", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-routes-launch-"));
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  // The arguments of the spawned command. The spawn then fails, so nothing runs.
  async function launchArgs(extra: Partial<EngineLaunchOptions>): Promise<string[]> {
    const spawned: EngineCommand[] = [];
    const spawner: ProcessSpawner = {
      spawn(command) {
        spawned.push(command);
        throw new Error("the test spawns nothing");
      },
    };
    const launch = createEngineHost({ spawner }).launch({
      deviceConfig: sampleDesktopConfig(),
      proxy: null,
      userDataDir: join(dir, "profile"),
      socketPath: join(dir, "engine.sock"),
      googleServices: true,
      hideExtensions: false,
      window: { title: "test", color: "#2563EB", size: null, linuxClass: null },
      ...extra,
    });
    await expect(launch).rejects.toThrow("the test spawns nothing");
    return spawned[0]!.args;
  }

  it.each([["the fake engine", {}], ["a real engine", { enginePath: "/opt/engine/chrome" }]])("passes the switch to %s", async (_name, engine) => {
    const proxyRoutesPath = join(dir, "routes.json");
    const added = `--antidetect-proxy-routes=${proxyRoutesPath}`;
    const plain = await launchArgs(engine);
    const routed = await launchArgs({ ...engine, proxyRoutesPath });
    expect(plain.some((arg) => arg.startsWith("--antidetect-proxy-routes"))).toBe(false);
    expect(routed).toContain(added);
    expect(routed.filter((arg) => arg !== added)).toEqual(plain);
    expect(await launchArgs({ ...engine, proxyRoutesPath, headless: true })).toEqual(await launchArgs({ ...engine, headless: true }));
  });
});
