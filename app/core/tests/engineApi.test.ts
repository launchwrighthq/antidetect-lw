// The engine API of engine-version-updates spec 2.13: the engine list and its
// states (D15), the retention rules of DELETE /api/engines/:version (D15), the
// per-profile pin of PATCH /api/profiles/:id (D12, D13), the profile and device
// read models, and the behind-stable flag (D16). The store is in memory over
// fake engines, so a launch runs the fake engine of the pinned major.

import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { classifyEngines, type EngineStore, type InstalledEngine } from "../src/engineStore.ts";
import { startCoreHarness, type CoreHarness } from "./support/coreHarness.ts";

interface MemoryStore extends EngineStore {
  // Visible after POST /api/engines/rescan, as a new folder is.
  add(engine: InstalledEngine): void;
}

function fakeEngine(version: string, overrides: Partial<InstalledEngine> = {}): InstalledEngine {
  return {
    version,
    major: Number(version.split(".")[0]),
    target: "fake",
    source: "store",
    path: null,
    folder: null,
    stableDate: null,
    nextStableDate: null,
    installedAt: "2026-11-20T00:00:00.000Z",
    condition: "ok",
    problem: null,
    ...overrides,
  };
}

function memoryStore(releaseMajors: number[], initial: InstalledEngine[]): MemoryStore {
  let folders = [...initial];
  let engines = classifyEngines(folders, releaseMajors);
  const usable = () => engines.filter((engine) => engine.condition === "ok");
  return {
    list: () => [...engines],
    rescan: async () => {
      engines = classifyEngines(folders, releaseMajors);
      return [...engines];
    },
    latest: () => usable().reduce<InstalledEngine | null>((best, engine) => (!best || engine.major > best.major ? engine : best), null),
    forMajor: (major) => usable().find((engine) => engine.major === major) ?? null,
    remove: async (version) => {
      folders = folders.filter((engine) => engine.version !== version);
      engines = classifyEngines(folders, releaseMajors);
    },
    add: (engine) => folders.push(engine),
  };
}

interface Reply<T = Record<string, unknown>> {
  status: number;
  body: T;
}

interface EngineRow {
  version: string;
  state: string;
  profilesPinned: number;
  profilesOnLatest: number;
  running: number;
  behindStable: boolean;
}

describe("engine API", () => {
  let dir: string;
  let harness: CoreHarness | undefined;
  let today = new Date("2026-11-23T09:00:00Z");

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-engines-"));
    today = new Date("2026-11-23T09:00:00Z");
  });

  afterEach(async () => {
    await harness?.service.stop();
    harness = undefined;
    await rm(dir, { recursive: true, force: true });
  });

  async function start(store: EngineStore): Promise<CoreHarness> {
    harness = await startCoreHarness(dir, undefined, { engines: store, now: () => today });
    return harness;
  }

  async function call<T = Record<string, unknown>>(method: string, path: string, body?: unknown): Promise<Reply<T>> {
    const response = await fetch(`${harness!.base}${path}`, {
      method,
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    return { status: response.status, body: (text.length > 0 ? JSON.parse(text) : null) as T };
  }

  async function createProfile(name: string, options?: Record<string, unknown>): Promise<string> {
    const created = await call<{ id: string }>("POST", "/api/profiles", { name, deviceProfileId: "dev-desktop", options });
    expect(created.status).toBe(200);
    return created.body.id;
  }

  async function engines(): Promise<Map<string, EngineRow>> {
    const listed = await call<EngineRow[]>("GET", "/api/engines");
    expect(listed.status).toBe(200);
    return new Map(listed.body.map((row) => [row.version, row]));
  }

  async function writeLastVersion(profileId: string, version: string): Promise<void> {
    const profile = await harness!.profiles.get(profileId);
    await writeFile(join(profile!.userDataDir, "Last Version"), version);
  }

  function threeMajors(): MemoryStore {
    return memoryStore(
      [139, 141, 152],
      [
        fakeEngine("139.0.7258.66"),
        fakeEngine("141.0.7390.54"),
        fakeEngine("152.0.7977.54"),
        fakeEngine("150.0.7871.2"),
        fakeEngine("151.0.1.1", { condition: "broken", problem: "no readable engine.json" }), // publish-audit: allow version string
        fakeEngine("141.0.7390.54", { source: "env", target: "env" }),
      ],
    );
  }

  it("lists each engine with its state, its pins and its Latest profiles", async () => {
    await start(threeMajors());
    const pinned = await createProfile("Pinned");
    await createProfile("On-latest-1");
    await createProfile("On-latest-2");
    expect((await call("PATCH", `/api/profiles/${pinned}`, { engineMajor: 139 })).status).toBe(200);

    const rows = await call<Array<EngineRow & { source: string }>>("GET", "/api/engines");
    expect(rows.body.map((row) => [row.version, row.source, row.state, row.profilesPinned, row.profilesOnLatest, row.running])).toEqual([
      ["152.0.7977.54", "store", "latest", 0, 2, 0],
      ["151.0.1.1", "store", "broken", 0, 0, 0], // publish-audit: allow version string
      ["150.0.7871.2", "store", "no-device-data", 0, 0, 0],
      ["141.0.7390.54", "env", "fallback", 0, 0, 0],
      ["141.0.7390.54", "store", "replaced", 0, 0, 0],
      ["139.0.7258.66", "store", "pinned", 1, 0, 0],
    ]);
  });

  it("refuses to remove the Latest, fallback, pinned and env engines, naming the rule, and removes a removable one", async () => {
    const store = memoryStore([139, 141, 152], [fakeEngine("139.0.7258.66"), fakeEngine("141.0.7390.54"), fakeEngine("152.0.7977.54")]);
    await start(store);
    const pinned = await createProfile("Pinned");
    await call("PATCH", `/api/profiles/${pinned}`, { engineMajor: 139 });

    for (const [version, rule] of [
      ["152.0.7977.54", "latest"],
      ["141.0.7390.54", "fallback"],
      ["139.0.7258.66", "pinned"],
    ] as const) {
      const refused = await call<{ code: string; rule: string; message: string }>("DELETE", `/api/engines/${version}`);
      expect(refused.status).toBe(409);
      expect(refused.body).toMatchObject({ code: "engine_in_use", rule });
      expect(refused.body.message).toContain(version);
    }
    expect((await engines()).size).toBe(3);

    expect((await call("PATCH", `/api/profiles/${pinned}`, { engineMajor: null })).status).toBe(200);
    expect((await call("DELETE", "/api/engines/139.0.7258.66")).status).toBe(204);
    expect([...(await engines()).keys()]).toEqual(["152.0.7977.54", "141.0.7390.54"]);
    expect((await call("DELETE", "/api/engines/139.0.7258.66")).body).toMatchObject({ code: "no_such_engine" });
  });

  it("never removes the env engine", async () => {
    await start(memoryStore([141, 152], [fakeEngine("152.0.7977.54"), fakeEngine("141.0.7390.54", { source: "env", target: "env" })]));
    const refused = await call<{ code: string; rule: string }>("DELETE", "/api/engines/141.0.7390.54");
    expect(refused.status).toBe(409);
    expect(refused.body).toMatchObject({ code: "engine_in_use", rule: "env" });
  });

  it("keeps a replaced engine while a session runs on it, then removes it", async () => {
    const store = memoryStore([141, 152], [fakeEngine("141.0.7390.54"), fakeEngine("152.0.7977.54")]);
    await start(store);
    const pinned = await createProfile("Pinned");
    await call("PATCH", `/api/profiles/${pinned}`, { engineMajor: 141 });
    const launched = await call<{ engineVersion: string }>("POST", `/api/profiles/${pinned}/launch`);
    expect(launched.status).toBe(200);
    expect(launched.body.engineVersion).toBe("141.0.7390.54");

    store.add(fakeEngine("141.0.7390.99"));
    const rescanned = await call<EngineRow[]>("POST", "/api/engines/rescan");
    expect(rescanned.body.map((row) => [row.version, row.state, row.running])).toEqual([
      ["152.0.7977.54", "latest", 0],
      ["141.0.7390.99", "pinned", 0],
      ["141.0.7390.54", "replaced", 1],
    ]);
    const refused = await call<{ code: string; rule: string }>("DELETE", "/api/engines/141.0.7390.54");
    expect(refused.status).toBe(409);
    expect(refused.body).toMatchObject({ code: "engine_in_use", rule: "running" });

    expect((await call("POST", `/api/profiles/${pinned}/stop`)).status).toBe(200);
    expect((await call("DELETE", "/api/engines/141.0.7390.54")).status).toBe(204);
    expect([...(await engines()).keys()]).toEqual(["152.0.7977.54", "141.0.7390.99"]);
  });

  it("refuses a pin to a major that is not installed, or older than the profile data", async () => {
    await start(memoryStore([141, 152], [fakeEngine("141.0.7390.54"), fakeEngine("152.0.7977.54")]));
    const id = await createProfile("Pin-checks");

    const missing = await call<{ code: string; message: string }>("PATCH", `/api/profiles/${id}`, { engineMajor: 158 });
    expect(missing.status).toBe(422);
    expect(missing.body.code).toBe("engine_not_installed");
    expect(missing.body.message).toContain("tools/engine-install.sh 158");

    await writeLastVersion(id, "152.0.7977.54");
    const older = await call<{ code: string; dataVersion: string; message: string }>("PATCH", `/api/profiles/${id}`, { engineMajor: 141 });
    expect(older.status).toBe(409);
    expect(older.body).toMatchObject({ code: "engine_downgrade", dataVersion: "152.0.7977.54" });
    expect(older.body.message).toContain("Chrome 141");

    const viaOptions = await call("GET", `/api/profiles/${id}`);
    const options = (viaOptions.body as { options: Record<string, unknown> }).options;
    expect((await call("PATCH", `/api/profiles/${id}`, { options: { ...options, engineMajor: 141 } })).status).toBe(409);

    const detail = await call<{ engine: { mode: string; major: number | null; dataVersion: string | null } }>("GET", `/api/profiles/${id}`);
    expect(detail.body.engine).toMatchObject({ mode: "latest", major: 152, dataVersion: "152.0.7977.54" });
    expect((await call("PATCH", `/api/profiles/${id}`, { engineMajor: 152 })).status).toBe(200);
  });

  it("shows the major of the next launch on the profiles and the newest major on the devices", async () => {
    await start(memoryStore([141, 152], [fakeEngine("141.0.7390.54"), fakeEngine("152.0.7977.54")]));
    const latest = await createProfile("Latest", { engineMajor: 141 });
    const pinned = await createProfile("Pinned");
    await call("PATCH", `/api/profiles/${pinned}`, { engineMajor: 141 });

    const listed = await call<Array<{ id: string; device: { chromeVersion: string }; engine: Record<string, unknown> }>>("GET", "/api/profiles");
    const byId = new Map(listed.body.map((profile) => [profile.id, profile]));
    expect(byId.get(latest)!.device.chromeVersion).toBe("152");
    expect(byId.get(latest)!.engine).toEqual({ mode: "latest", major: 152, behindStable: false, dataVersion: null, snapshot: null });
    expect(byId.get(pinned)!.device.chromeVersion).toBe("141");
    expect(byId.get(pinned)!.engine).toMatchObject({ mode: "pinned", major: 141 });

    const detail = await call<{ device: { chromeVersion: string }; options: { engineMajor: number | null } }>("GET", `/api/profiles/${pinned}`);
    expect(detail.body.device.chromeVersion).toBe("141");
    expect(detail.body.options.engineMajor).toBe(141);

    const devices = await call<Array<{ chromeVersion: string }>>("GET", "/api/devices");
    expect(devices.body.length).toBeGreaterThan(0);
    expect(new Set(devices.body.map((device) => device.chromeVersion))).toEqual(new Set(["152"]));

    const launched = await call<{ engineVersion: string }>("POST", `/api/profiles/${latest}/launch`);
    expect(launched.body.engineVersion).toBe("152.0.7977.54");
    await call("POST", `/api/profiles/${latest}/stop`);
  });

  it("flags behind stable on the engine list and the profile 15 days after the next stable date, not 13", async () => {
    await start(
      memoryStore([141, 152], [fakeEngine("141.0.7390.54"), fakeEngine("152.0.7977.54", { nextStableDate: "2026-12-08" })]),
    );
    const id = await createProfile("Stale");
    const flags = async () => ({
      engine: (await engines()).get("152.0.7977.54")!.behindStable,
      profile: (await call<{ engine: { behindStable: boolean } }>("GET", `/api/profiles/${id}`)).body.engine.behindStable,
    });

    today = new Date("2026-12-21T09:00:00Z");
    expect(await flags()).toEqual({ engine: false, profile: false });
    today = new Date("2026-12-23T09:00:00Z");
    expect(await flags()).toEqual({ engine: true, profile: true });
  });
});
