// The table of agent-display spec 2.8 (D9, R7) over stub host facts, and the
// outcomes of one live move (2.7).

import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EngineCallError, type AutomationClient } from "@antidetect/engine-host";
import { createHiddenDisplays, moveEngine, type HiddenDisplayFacts, type InstalledEngine } from "../src/index.ts";

let dir: string;
let binary: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "antidetect-hidden-forms-"));
  binary = join(dir, "chrome");
  await writeFile(binary, "engine");
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

function engine(path: string | null): InstalledEngine {
  return {
    version: "159.0.8154.58",
    major: 159,
    target: "linux-x64",
    source: "store",
    path,
    folder: null,
    stableDate: null,
    nextStableDate: null,
    installedAt: "2026-12-16T00:00:00.000Z",
    condition: "ok",
    problem: null,
  };
}

const KWIN_GAP = "a hidden display is not available: no kwin_wayland on PATH";

function facts(overrides: Partial<HiddenDisplayFacts> & { scans?: string[] } = {}): HiddenDisplayFacts {
  return {
    realEngine: true,
    desktopSessionGap: () => null,
    privateScreenGap: () => null,
    hasLiveMove: async (path) => {
      overrides.scans?.push(path);
      return true;
    },
    ...overrides,
  };
}

describe("the hidden form (spec 2.8)", () => {
  it("desktop session and an engine with the live move: in place, no gap", async () => {
    const scans: string[] = [];
    const displays = createHiddenDisplays(facts({ scans, privateScreenGap: () => KWIN_GAP }));
    expect(await displays.formFor(engine(binary))).toBe("in_place");
    expect(await displays.gapFor(engine(binary))).toBeNull();
    expect(scans).toEqual([binary]);
  });

  it("desktop session and an older engine: the private screen, and its gap names the update", async () => {
    const displays = createHiddenDisplays(facts({ hasLiveMove: async () => false }));
    expect(await displays.formFor(engine(binary))).toBe("private_screen");
    expect(await displays.gapFor(engine(binary))).toBeNull();
    const windows = createHiddenDisplays(facts({ hasLiveMove: async () => false, privateScreenGap: () => "a hidden display is not available: the host is win32, not Linux" }));
    expect(await windows.gapFor(engine(binary))).toBe(
      "a hidden display is not available: the host is win32, not Linux; an engine with the live move hides windows with none of this, so update the engine",
    );
  });

  it("no desktop session: the private screen whatever the engine, and Show has no desktop", async () => {
    const displays = createHiddenDisplays(facts({ desktopSessionGap: () => "no DISPLAY", privateScreenGap: () => KWIN_GAP }));
    expect(await displays.formFor(engine(binary))).toBe("private_screen");
    expect(await displays.gapFor(engine(binary))).toBe(KWIN_GAP);
    expect(displays.desktopGap()).toBe("no DISPLAY");
  });

  it("the fake engine is in place on every host, with no gap", async () => {
    const displays = createHiddenDisplays(facts({ realEngine: false, desktopSessionGap: () => "no DISPLAY", privateScreenGap: () => KWIN_GAP }));
    expect(await displays.formFor(engine(null))).toBe("in_place");
    expect(await displays.gapFor(null)).toBeNull();
    expect(displays.desktopGap()).toBeNull();
  });

  it("scans a binary once, and again after the file changes", async () => {
    const scans: string[] = [];
    const displays = createHiddenDisplays(facts({ scans }));
    await displays.formFor(engine(binary));
    await displays.formFor(engine(binary));
    expect(scans).toHaveLength(1);
    await writeFile(binary, "republished engine");
    await displays.formFor(engine(binary));
    expect(scans).toHaveLength(2);
  });
});

describe("moveEngine (spec 2.7)", () => {
  const client = (direct: () => Promise<unknown>) => ({ direct }) as unknown as Pick<AutomationClient, "direct">;

  it("moved on the answer of the new state", async () => {
    expect(await moveEngine(client(async () => ({ onDesktop: false })), "hidden")).toBe("moved");
  });

  it("no_live_move for unknown_method and for an engine with no endpoint", async () => {
    expect(await moveEngine(client(() => Promise.reject(new EngineCallError("unknown_method", "x"))), "hidden")).toBe("no_live_move");
    expect(await moveEngine(client(() => Promise.reject(new EngineCallError("NO_AUTOMATION_ENDPOINT", "x"))), "visible")).toBe("no_live_move");
  });

  it("ended when the engine socket closes", async () => {
    expect(await moveEngine(client(() => Promise.reject(new Error("engine socket closed"))), "visible")).toBe("ended");
  });

  it("503 display_failed for an engine error, a wrong answer and no answer in time", async () => {
    await expect(moveEngine(client(() => Promise.reject(new EngineCallError("internal", "no window"))), "hidden")).rejects.toMatchObject({
      statusCode: 503,
      code: "display_failed",
    });
    await expect(moveEngine(client(async () => ({ onDesktop: true })), "hidden")).rejects.toMatchObject({ code: "display_failed" });
    await expect(moveEngine(client(() => new Promise(() => {})), "hidden", 20)).rejects.toMatchObject({
      code: "display_failed",
      message: expect.stringContaining("no answer from the engine in 20 ms"),
    });
  });

  it("lets another error go up", async () => {
    await expect(moveEngine(client(() => Promise.reject(new TypeError("bug"))), "hidden")).rejects.toBeInstanceOf(TypeError);
  });
});
