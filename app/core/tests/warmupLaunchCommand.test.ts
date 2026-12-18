// D14, the command part (profile-warmup spec 2.13): a warm-up session of a plan
// launches through SessionManager.launch with display hidden, so the engine host
// builds the real engine command on its hidden path (engineCommand.ts). The
// command holds no DevTools port, no extension and no automation switch.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createEngineHost, type EngineCommand, type EngineProcessHandle, type EngineExit, type HiddenDisplay } from "@antidetect/engine-host";
import type { WarmupPlan } from "@antidetect/contracts";
import { createFakeClock } from "../src/warmup/clock.ts";
import { fakeEngineList, staticEngineStore } from "../src/engineStore.ts";
import { createWarmupProfile, postJson, startCoreHarness, tickWarmup, waitFor, type CoreHarness } from "./support/coreHarness.ts";

const ENGINE_PATH = "/opt/antidetect/engine/chrome";
const WAYLAND = "/run/user/1000/antidetect-hidden-warmup";
const FORBIDDEN_SWITCHES = ["--remote-debugging-port", "--remote-debugging-pipe", "--load-extension", "--enable-automation"];

// A real-engine host with a recording spawner and a compositor double. The
// engine double never opens its socket, so the launch ends as a plain browser.
function recordingRealHost(commands: EngineCommand[]) {
  let pid = 7000;
  return createEngineHost({
    engineArgs: ["--password-store=basic"],
    endpointGraceMs: 50,
    stopGraceMs: 50,
    spawner: {
      spawn(command): EngineProcessHandle {
        commands.push(command);
        let finish: (exit: EngineExit) => void = () => {};
        const exited = new Promise<EngineExit>((resolve) => (finish = resolve));
        return { pid: pid++, exited, kill: (signal = "SIGTERM") => finish({ code: null, signal }) };
      },
    },
    startHiddenDisplay: async (): Promise<HiddenDisplay> => ({
      waylandDisplay: WAYLAND,
      busAddress: "unix:path=/run/user/1000/antidetect-lw/hidden-warmup/bus",
      software: false,
      exited: new Promise<EngineExit>(() => {}),
      stop: async () => {},
    }),
  });
}

describe("warm-up launch command (D14)", () => {
  let dir: string;
  let core: CoreHarness;
  const commands: EngineCommand[] = [];

  beforeEach(async () => {
    commands.length = 0;
    dir = await mkdtemp(join(tmpdir(), "antidetect-warmup-cmd-"));
    core = await startCoreHarness(dir, undefined, {
      wrapEngineHost: () => recordingRealHost(commands),
      // One real engine at ENGINE_PATH, so the launch builds the real command.
      engines: staticEngineStore([{ ...fakeEngineList([152])[0]!, source: "env", path: ENGINE_PATH }]),
      warmup: { clock: createFakeClock(new Date("2026-11-23T09:00:00.000Z")), exitCountry: "DE" },
    });
  });

  afterEach(async () => {
    await core.service.stop();
    await rm(dir, { recursive: true, force: true });
  });

  it("launches hidden on the private compositor with no DevTools port, extension or automation switch", async () => {
    const id = await createWarmupProfile(core.base);
    const plan = await postJson<WarmupPlan>(core.base, "/api/warmup/plans", { profileIds: [id], days: 1 });
    expect(plan.settings.display).toBe("hidden");
    await tickWarmup(core);
    await waitFor(() => commands.some((command) => command.file === ENGINE_PATH), "the warm-up engine launch", 30_000);

    const engine = commands.find((command) => command.file === ENGINE_PATH);
    expect(engine).toBeDefined();
    expect(engine!.env?.WAYLAND_DISPLAY).toBe(WAYLAND);
    expect(engine!.args).toContain("--ozone-platform=wayland");
    expect(engine!.args.some((arg) => arg.startsWith("--antidetect-device-config="))).toBe(true);
    for (const forbidden of FORBIDDEN_SWITCHES) {
      expect(engine!.args.filter((arg) => arg === forbidden || arg.startsWith(`${forbidden}=`))).toEqual([]);
    }
    await postJson(core.base, `/api/warmup/plans/${plan.id}/stop`, {});
    await waitFor(() => core.sessions.get(id) === undefined, "the warm-up session stop", 30_000);
  }, 60_000);
});
