// The engine of each launch through the running core (engine-version-updates
// D12, D13, D14). The default harness store holds the fake engines of Chrome 141,
// 152 and 159. A store of engine folders whose binaries are text files runs through
// a host wrapper that records the engine path and starts the fake engine.

import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { EngineHost } from "@antidetect/engine-host";
import type { ProfileOptions } from "@antidetect/contracts";
import { loadReleases } from "@antidetect/device-catalog";
import { listPresets, openEngineStore, type EngineStore, type ProfileSummary } from "../src/index.ts";
import { installTestEngine, postJson, startCoreHarness, type CoreHarness } from "./support/coreHarness.ts";

const releases = loadReleases();

interface Reply {
  status: number;
  body: Record<string, unknown>;
}

async function post(base: string, path: string): Promise<Reply> {
  const response = await fetch(`${base}${path}`, { method: "POST" });
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

describe("the engine of a launch", () => {
  let dir: string;
  let harness: CoreHarness | undefined;
  // Profile id to the options a launch reads on top of the stored ones.
  let overrides: Map<string, Partial<ProfileOptions>>;
  let enginePaths: (string | undefined)[];

  // Records the engine path of each launch and runs the fake engine.
  function fakeForEveryPath(host: EngineHost): EngineHost {
    return {
      launch: ({ enginePath, ...options }) => {
        enginePaths.push(enginePath);
        return host.launch(options);
      },
    };
  }

  async function start(engines?: EngineStore): Promise<CoreHarness> {
    harness = await startCoreHarness(dir, undefined, {
      wrapEngineHost: fakeForEveryPath,
      wrapOptions: (id, options) => ({ ...options, ...overrides.get(id) }),
      ...(engines ? { engines } : {}),
    });
    return harness;
  }

  async function createProfile(core: CoreHarness, deviceProfileId = "dev-desktop"): Promise<string> {
    return (await postJson<ProfileSummary>(core.base, "/api/profiles", { name: "engine-test", deviceProfileId })).id;
  }

  async function userDataDir(core: CoreHarness, id: string): Promise<string> {
    const folder = (await core.profiles.get(id))!.userDataDir;
    await mkdir(folder, { recursive: true });
    return folder;
  }

  async function fingerprint(core: CoreHarness, id: string) {
    return core.sessions.get(id)!.automation.readFingerprint();
  }

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-engine-launch-"));
    overrides = new Map();
    enginePaths = [];
  });

  afterEach(async () => {
    await harness?.service.stop();
    harness = undefined;
    await rm(dir, { recursive: true, force: true });
  });

  it("launches a Latest profile on 159 and a profile pinned to 141 on 141, with each release file's brands", async () => {
    const core = await start();
    const latest = await createProfile(core);
    const pinned = await createProfile(core);
    overrides.set(pinned, { engineMajor: 141 });

    expect((await post(core.base, `/api/profiles/${latest}/launch`)).status).toBe(200);
    expect((await post(core.base, `/api/profiles/${pinned}/launch`)).status).toBe(200);

    expect(core.sessions.get(latest)!.engineVersion).toBe("159.0.8154.58");
    expect(core.sessions.get(pinned)!.engineVersion).toBe("141.0.7390.54");
    for (const [id, major] of [[latest, 159], [pinned, 141]] as const) {
      const release = releases.get(major)!;
      const read = await fingerprint(core, id);
      expect(read.chromeVersion).toBe(release.fullVersion);
      expect(read.navigator.userAgent).toBe(release.userAgent.Windows);
      expect(read.navigator.userAgentData.brands).toEqual(release.brands);
      expect(read.navigator.userAgentData.fullVersionList).toEqual(release.fullVersionList);
      expect(read.tls.templateId).toBe(`chrome-${major}-win-x64`);
    }
    // The fake engines have no binary path.
    expect(enginePaths).toEqual([undefined, undefined]);
  });

  it("applies the engine release to a hardware preset and to a devices.db row stored at 141", async () => {
    const core = await start();
    const preset = listPresets().find((item) => item.platform === "macOS")!;
    const presetProfile = await createProfile(core);
    overrides.set(presetProfile, { hardwarePresetId: preset.id, engineMajor: 141 });
    const rowProfile = await createProfile(core, "dev-mobile");

    await postJson(core.base, `/api/profiles/${presetProfile}/launch`);
    await postJson(core.base, `/api/profiles/${rowProfile}/launch`);

    const presetRead = await fingerprint(core, presetProfile);
    expect(presetRead.chromeVersion).toBe("141.0.7390.54");
    expect(presetRead.navigator.userAgent).toBe(releases.get(141)!.userAgent.macOS);
    expect(presetRead.screen).toEqual(preset.deviceConfig.screen);
    const rowRead = await fingerprint(core, rowProfile);
    expect(rowRead.chromeVersion).toBe("159.0.8154.58");
    expect(rowRead.navigator.userAgent).toBe(releases.get(159)!.userAgent.Android);
    expect(rowRead.navigator.userAgentData.brands).toEqual(releases.get(159)!.brands);
    expect(rowRead.plugins).toEqual(releases.get(159)!.plugins.mobile);
  });

  it("keeps the engine of a running session when the store changes, and the next launch takes the new Latest", async () => {
    const storeDir = join(dir, "engines");
    const older = await installTestEngine(storeDir, "141.0.7390.54");
    const newer = await installTestEngine(storeDir, "152.0.7977.60");
    const engines = await openEngineStore({ dir: storeDir, releaseMajors: [141, 152], fakeWhenEmpty: true });
    const core = await start(engines);
    const id = await createProfile(core);

    await postJson(core.base, `/api/profiles/${id}/launch`);
    expect(enginePaths).toEqual([newer]);
    const before = await fingerprint(core, id);
    expect(before.chromeVersion).toBe("152.0.7977.60");
    expect(before.navigator.userAgentData.fullVersionList).toEqual([
      { brand: "Chromium", version: "152.0.7977.60" },
      { brand: "Not?A_Brand", version: "24.0.0.0" }, // publish-audit: allow version string
      { brand: "Google Chrome", version: "152.0.7977.60" },
    ]);

    await engines.remove("152.0.7977.60");
    expect(engines.latest()?.version).toBe("141.0.7390.54");
    expect(core.sessions.get(id)!.engineVersion).toBe("152.0.7977.60");
    expect((await fingerprint(core, id)).chromeVersion).toBe("152.0.7977.60");

    await postJson(core.base, `/api/profiles/${id}/stop`);
    await postJson(core.base, `/api/profiles/${id}/launch`);
    expect(enginePaths).toEqual([newer, older]);
    expect(core.sessions.get(id)!.engineVersion).toBe("141.0.7390.54");
  });

  it("refuses a pin to a major that is not installed with 422 engine_not_installed", async () => {
    const core = await start();
    const id = await createProfile(core);
    overrides.set(id, { engineMajor: 158 });
    const reply = await post(core.base, `/api/profiles/${id}/launch`);
    expect(reply).toEqual({
      status: 422,
      body: expect.objectContaining({ code: "engine_not_installed", major: 158, install: "tools/engine-install.sh 158" }),
    });
    expect(enginePaths).toEqual([]);
  });

  it("never launches an engine of a major with no release file", async () => {
    const storeDir = join(dir, "engines");
    await installTestEngine(storeDir, "150.0.7871.20");
    await installTestEngine(storeDir, "141.0.7390.54");
    const core = await start(await openEngineStore({ dir: storeDir, releaseMajors: [141, 152], fakeWhenEmpty: true }));
    const id = await createProfile(core);
    overrides.set(id, { engineMajor: 150 });
    expect(await post(core.base, `/api/profiles/${id}/launch`)).toMatchObject({ status: 422, body: { code: "engine_not_installed", major: 150 } });
    overrides.delete(id);
    await postJson(core.base, `/api/profiles/${id}/launch`);
    expect(core.sessions.get(id)!.engineVersion).toBe("141.0.7390.54");
  });

  it("refuses data of 152 on a 141 pin with 409 engine_downgrade and leaves the folder as it was", async () => {
    const core = await start();
    const id = await createProfile(core);
    overrides.set(id, { engineMajor: 141 });
    const folder = await userDataDir(core, id);
    await writeFile(join(folder, "Last Version"), "152.0.7977.54");
    await writeFile(join(folder, "Preferences"), "{}");

    const reply = await post(core.base, `/api/profiles/${id}/launch`);

    expect(reply).toEqual({
      status: 409,
      body: expect.objectContaining({ code: "engine_downgrade", dataVersion: "152.0.7977.54", engineVersion: "141.0.7390.54" }),
    });
    expect((await readdir(folder)).sort()).toEqual(["Last Version", "Preferences"]);
    expect(await readFile(join(folder, "Last Version"), "utf8")).toBe("152.0.7977.54");
    expect(existsSync(join(dir, "engine-snapshots"))).toBe(false);
    expect(enginePaths).toEqual([]);
  });

  it("takes a snapshot without the cache folders before the first launch from 141 data on 159", async () => {
    const core = await start();
    const id = await createProfile(core);
    const folder = await userDataDir(core, id);
    await writeFile(join(folder, "Last Version"), "141.0.7390.54");
    await mkdir(join(folder, "Default", "Cache"), { recursive: true });
    await mkdir(join(folder, "Default", "Code Cache"), { recursive: true });
    await mkdir(join(folder, "ShaderCache"), { recursive: true });
    await writeFile(join(folder, "Default", "Cookies"), "cookies");

    await postJson(core.base, `/api/profiles/${id}/launch`);

    const snapshot = join(dir, "engine-snapshots", id, "141.0.7390.54");
    expect(await readFile(join(snapshot, "Default", "Cookies"), "utf8")).toBe("cookies");
    expect(await readdir(join(snapshot, "Default"))).toEqual(["Cookies"]);
    expect((await readdir(snapshot)).sort()).toEqual(["Default", "Last Version"]);
    expect(core.sessions.get(id)!.engineVersion).toBe("159.0.8154.58");
  });
});
