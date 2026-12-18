// The state and retention rules of the installed engines (engine-version-updates
// spec D15): Latest, pinned, running and the fallback stay; an env engine is
// never removable; any other engine is removable.

import { describe, expect, it } from "vitest";
import type { InstalledEngine } from "../src/engineStore.ts";
import { engineDto, engineState, retentionRules, type EngineFacts } from "../src/engineStates.ts";

function engine(version: string, overrides: Partial<InstalledEngine> = {}): InstalledEngine {
  return {
    version,
    major: Number(version.split(".")[0]),
    target: "linux-x64",
    source: "store",
    path: `/engines/${version}/chrome`,
    folder: `/engines/${version}`,
    stableDate: null,
    nextStableDate: null,
    installedAt: "2026-11-20T00:00:00.000Z",
    condition: "ok",
    problem: null,
    ...overrides,
  };
}

const latest = engine("158.0.8127.36", { nextStableDate: "2026-12-08" });
const fallback = engine("157.0.8103.79");
const replaced = engine("157.0.8103.50", { condition: "replaced" });
const older = engine("156.0.8078.20");
const oldest = engine("141.0.7390.54");
const broken = engine("155.0.1.1", { condition: "broken", problem: "no readable engine.json" }); // publish-audit: allow version string
const noData = engine("150.0.1.1", { condition: "no-device-data", problem: "No device data for Chrome 150" }); // publish-audit: allow version string

function facts(overrides: Partial<EngineFacts> = {}): EngineFacts {
  return {
    engines: [latest, fallback, replaced, older, oldest, broken, noData],
    latest,
    pinnedMajors: new Map([[156, 2]]),
    latestProfiles: 5,
    running: new Map([[replaced.version, 1]]),
    today: new Date("2026-11-23T00:00:00Z"),
    ...overrides,
  };
}

describe("engine states", () => {
  it("gives each engine one state", () => {
    const states = facts().engines.map((entry) => [entry.version, engineState(entry, facts())]);
    expect(states).toEqual([
      ["158.0.8127.36", "latest"],
      ["157.0.8103.79", "fallback"],
      ["157.0.8103.50", "replaced"],
      ["156.0.8078.20", "pinned"],
      ["141.0.7390.54", "removable"],
      ["155.0.1.1", "broken"], // publish-audit: allow version string
      ["150.0.1.1", "no-device-data"], // publish-audit: allow version string
    ]);
  });

  it("takes the newest installed major below Latest as the fallback, not only Latest minus one", () => {
    const sparse = facts({ engines: [latest, oldest], pinnedMajors: new Map() });
    expect(engineState(oldest, sparse)).toBe("fallback");
  });

  it("counts pins on the runnable point and Latest profiles on the Latest engine", () => {
    expect(engineDto(older, facts())).toMatchObject({ state: "pinned", profilesPinned: 2, profilesOnLatest: 0 });
    expect(engineDto(latest, facts())).toMatchObject({ state: "latest", profilesPinned: 0, profilesOnLatest: 5, running: 0 });
    expect(engineDto(replaced, facts())).toMatchObject({ state: "replaced", running: 1 });
  });
});

describe("retention rules", () => {
  it("keeps Latest, pinned, running and the fallback, and names each rule", () => {
    expect(retentionRules(latest, facts())).toEqual(["latest"]);
    expect(retentionRules(older, facts())).toEqual(["pinned"]);
    expect(retentionRules(replaced, facts())).toEqual(["running"]);
    expect(retentionRules(fallback, facts())).toEqual(["fallback"]);
  });

  it("lets the user remove a removable, replaced, broken or no-device-data engine", () => {
    const idle = facts({ running: new Map() });
    for (const entry of [oldest, replaced, broken, noData]) expect(retentionRules(entry, idle)).toEqual([]);
  });

  it("never removes the env engine", () => {
    const env = engine("141.0.7390.54", { source: "env", target: "env", folder: null });
    expect(retentionRules(env, facts({ engines: [latest, fallback, env] }))).toEqual(["env"]);
  });

  it("names every rule that holds, pinned first", () => {
    expect(retentionRules(fallback, facts({ pinnedMajors: new Map([[157, 1]]), running: new Map([[fallback.version, 2]]) }))).toEqual([
      "pinned",
      "running",
      "fallback",
    ]);
  });
});

describe("behind stable on the engine list", () => {
  it("marks an engine 15 days after its next stable date, and not 13 days after", () => {
    expect(engineDto(latest, facts({ today: new Date("2026-12-23T08:00:00Z") })).behindStable).toBe(true);
    expect(engineDto(latest, facts({ today: new Date("2026-12-21T08:00:00Z") })).behindStable).toBe(false);
  });
});
