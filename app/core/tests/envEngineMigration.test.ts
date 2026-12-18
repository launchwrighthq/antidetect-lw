// A core with only ANTIDETECT_ENGINE_PATH and an existing database launches
// every profile as before (engine-version-updates R5, 3.1). The database is made
// with the app schema as it was before profile_options.engine_major. The env
// engine reports 141.0.7390.54 through an injected reader, and a host wrapper
// records its path and starts the fake engine.

import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import type { EngineHost, EngineLaunchOptions } from "@antidetect/engine-host";
import { loadReleases } from "@antidetect/device-catalog";
import { sampleDesktopConfig, sampleMobileConfig } from "@antidetect/fake-engine";
import { SEEDED_STATUSES, SqliteProfileStore } from "@antidetect/profiles";
import { openEngineStore, releaseMajors } from "../src/index.ts";
import { postJson, startCoreHarness, type CoreHarness } from "./support/coreHarness.ts";

// The schema before this spec: profile_options without engine_major.
function schemaBeforeEngineMajor(): string {
  const current = readFileSync(createRequire(import.meta.url).resolve("@antidetect/contracts/db/app-schema.sql"), "utf8");
  const schema = current.replace(/,(\s*--[^\n]*)*\s*engine_major\s+INTEGER/, "");
  expect(schema).not.toMatch(/engine_major/);
  return schema;
}

describe("a core with only ANTIDETECT_ENGINE_PATH and an existing database", () => {
  let dir: string;
  let harness: CoreHarness | undefined;
  let launches: EngineLaunchOptions[];
  let profileIds: string[];

  async function seedOldDatabase(): Promise<void> {
    const db = new Database(join(dir, "app.db"));
    db.exec(schemaBeforeEngineMajor());
    // The statuses a database of the current release holds (organisation spec 2.2).
    const status = db.prepare("INSERT INTO profile_statuses (id, name, color, position, created_at) VALUES (?, ?, ?, ?, ?)");
    SEEDED_STATUSES.forEach((row, position) => status.run(row.id, row.name, row.color, position, new Date(0).toISOString()));
    const profiles = new SqliteProfileStore({ db, dataRoot: dir });
    const launched = await profiles.create({ name: "launched before", deviceProfileId: "dev-desktop" });
    const fresh = await profiles.create({ name: "never launched", deviceProfileId: "dev-mobile" });
    db.prepare("INSERT INTO profile_options (profile_id, google_services) VALUES (?, 1)").run(launched.id);
    db.close();
    await mkdir(launched.userDataDir, { recursive: true });
    await writeFile(join(launched.userDataDir, "Last Version"), "141.0.7390.54");
    profileIds = [launched.id, fresh.id];
  }

  function recordingHost(host: EngineHost): EngineHost {
    return {
      launch: ({ enginePath, ...options }) => {
        launches.push({ ...options, ...(enginePath ? { enginePath } : {}) });
        return host.launch(options);
      },
    };
  }

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-env-engine-"));
    launches = [];
    await seedOldDatabase();
  });

  afterEach(async () => {
    await harness?.service.stop();
    harness = undefined;
    await rm(dir, { recursive: true, force: true });
  });

  it("makes the env engine Latest and launches every profile on it at Chrome 141", async () => {
    const envBinary = join(dir, "antidetect-engine", "chrome");
    await mkdir(join(dir, "antidetect-engine"));
    await writeFile(envBinary, "engine build");
    const engines = await openEngineStore({
      dir: join(dir, "engines"),
      envEnginePath: envBinary,
      releaseMajors: releaseMajors(),
      fakeWhenEmpty: true,
      readVersion: async () => "141.0.7390.54",
    });
    expect(engines.list().map(({ version, source }) => ({ version, source }))).toEqual([{ version: "141.0.7390.54", source: "env" }]);

    harness = await startCoreHarness(dir, undefined, { engines, wrapEngineHost: recordingHost });
    const [launched, fresh] = profileIds as [string, string];
    for (const id of profileIds) await postJson(harness.base, `/api/profiles/${id}/launch`);

    expect(launches.map((launch) => launch.enginePath)).toEqual([envBinary, envBinary]);
    expect(launches[0]!.googleServices).toBe(true);
    expect(launches[1]!.googleServices).toBe(false);
    // The stored rows claim Chrome 141, the env engine major, so the claim stays
    // 141; the phone takes the reduced Android user agent of the release file (D14).
    const release = loadReleases().get(141)!;
    for (const [id, stored, platform] of [[launched, sampleDesktopConfig(), "Windows"], [fresh, sampleMobileConfig(), "Android"]] as const) {
      expect(harness.sessions.get(id)!.engineVersion).toBe("141.0.7390.54");
      const read = await harness.sessions.get(id)!.automation.readFingerprint();
      expect(read.chromeVersion).toBe(stored.chromeVersion);
      expect(read.navigator.userAgent).toBe(release.userAgent[platform]);
      expect(read.navigator.userAgentData.brands).toEqual(stored.navigator.userAgentData.brands);
      expect(read.navigator.userAgentData.fullVersionList).toEqual(stored.navigator.userAgentData.fullVersionList);
      expect(read.screen).toEqual(stored.screen);
    }
    expect(launches[0]!.deviceConfig.navigator.userAgent).toBe(sampleDesktopConfig().navigator.userAgent);
    // Same major as the data: no snapshot, and the migration moved no folder.
    expect(existsSync(join(dir, "engine-snapshots"))).toBe(false);
    const db = new Database(join(dir, "app.db"), { readonly: true });
    const columns = db.prepare("PRAGMA table_info(profile_options)").all() as { name: string }[];
    const majors = db.prepare("SELECT engine_major FROM profile_options").all() as { engine_major: number | null }[];
    db.close();
    expect(columns.map((column) => column.name)).toContain("engine_major");
    expect(majors.every((row) => row.engine_major === null)).toBe(true);
  });
});
