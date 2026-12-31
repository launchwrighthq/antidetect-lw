// The engine store scan (engine-version-updates D11, 2.7, 2.10). Engine folders
// hold a text file as the binary, so no browser runs; the env engine version
// comes from an injected reader.

import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openEngineStore, parseEngineManifest, resolveLaunchEngine, type HttpError } from "../src/index.ts";
import { installTestEngine } from "./support/coreHarness.ts";

const MAJORS = [141, 152];

let dir: string;
let storeDir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "antidetect-engine-store-"));
  storeDir = join(dir, "engines");
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

function summary(engines: { version: string; source: string; condition: string }[]) {
  return engines.map(({ version, source, condition }) => ({ version, source, condition }));
}

describe("openEngineStore", () => {
  it("lists engines 141 and 152 as usable and a folder without engine.json as broken", async () => {
    await installTestEngine(storeDir, "141.0.7390.54");
    const newest = await installTestEngine(storeDir, "152.0.7977.54");
    await mkdir(join(storeDir, "150.0.7871.20"), { recursive: true });
    await mkdir(join(storeDir, "158.0.8127.36.partial"), { recursive: true });

    const store = await openEngineStore({ dir: storeDir, releaseMajors: MAJORS, fakeWhenEmpty: true });

    expect(summary(store.list())).toEqual([
      { version: "152.0.7977.54", source: "store", condition: "ok" },
      { version: "150.0.7871.20", source: "store", condition: "broken" },
      { version: "141.0.7390.54", source: "store", condition: "ok" },
    ]);
    expect(store.list()[1]!.problem).toMatch(/no readable engine\.json/);
    const latest = store.latest()!;
    expect(latest).toMatchObject({ version: "152.0.7977.54", major: 152, path: newest, target: "linux-x64", nextStableDate: "2026-12-08" });
    expect(store.forMajor(141)?.version).toBe("141.0.7390.54");
    expect(store.forMajor(150)).toBeNull();
  });

  it("knows from engine.json whether a build has the automation endpoint", async () => {
    await installTestEngine(storeDir, "141.0.7390.54");
    const binary = await installTestEngine(storeDir, "152.0.7977.54", "engine", { "verify-automation": "pending" });
    const store = await openEngineStore({ dir: storeDir, releaseMajors: MAJORS, fakeWhenEmpty: true });
    expect(store.forMajor(152)?.automationEndpoint).toBe(true);
    expect(store.forMajor(141)?.automationEndpoint).toBe(false);

    const env = { dir: join(dir, "empty"), releaseMajors: MAJORS, fakeWhenEmpty: false, readVersion: async () => "152.0.7977.54" };
    expect((await openEngineStore({ ...env, envEnginePath: binary })).latest()?.automationEndpoint).toBe(true);
    const custom = join(dir, "chrome");
    await writeFile(custom, "custom");
    const unknown = (await openEngineStore({ ...env, envEnginePath: custom })).latest();
    expect(unknown?.condition).toBe("ok");
    expect(unknown?.automationEndpoint).toBeUndefined();
  });

  it("marks a binary whose sha256 differs from engine.json as broken", async () => {
    const binary = await installTestEngine(storeDir, "152.0.7977.54");
    await writeFile(binary, "a different build");
    const store = await openEngineStore({ dir: storeDir, releaseMajors: MAJORS, fakeWhenEmpty: false });
    expect(store.list()[0]).toMatchObject({ condition: "broken", path: null });
    expect(store.list()[0]!.problem).toMatch(/sha256 [0-9a-f]{64} differs from engine\.json/);
    expect(store.latest()).toBeNull();
  });

  it("lists a major with no release file as no-device-data and never launches it", async () => {
    await installTestEngine(storeDir, "150.0.7871.20");
    const store = await openEngineStore({ dir: storeDir, releaseMajors: MAJORS, fakeWhenEmpty: true });
    expect(store.list()).toEqual([
      expect.objectContaining({ version: "150.0.7871.20", condition: "no-device-data", problem: "No device data for Chrome 150" }),
    ]);
    expect(store.latest()).toBeNull();
    expect(() => resolveLaunchEngine(store, 150)).toThrow(/No usable engine of Chrome 150/);
  });

  it("runs only the newest point of a major and lists the older one as replaced", async () => {
    await installTestEngine(storeDir, "152.0.7977.54");
    await installTestEngine(storeDir, "152.0.7977.60");
    const store = await openEngineStore({ dir: storeDir, releaseMajors: MAJORS, fakeWhenEmpty: true });
    expect(summary(store.list())).toEqual([
      { version: "152.0.7977.60", source: "store", condition: "ok" },
      { version: "152.0.7977.54", source: "store", condition: "replaced" },
    ]);
    expect(store.forMajor(152)?.version).toBe("152.0.7977.60");
  });

  it("adds the ANTIDETECT_ENGINE_PATH engine with the version the binary reports", async () => {
    await installTestEngine(storeDir, "141.0.7390.54");
    const envBinary = join(dir, "chrome");
    await writeFile(envBinary, "env engine");
    const store = await openEngineStore({
      dir: storeDir,
      envEnginePath: envBinary,
      releaseMajors: MAJORS,
      fakeWhenEmpty: true,
      readVersion: async (binary) => (binary === envBinary ? "152.0.7977.54" : "0.0.0.0"),
    });
    expect(summary(store.list())).toEqual([
      { version: "152.0.7977.54", source: "env", condition: "ok" },
      { version: "141.0.7390.54", source: "store", condition: "ok" },
    ]);
    expect(store.latest()).toMatchObject({ source: "env", path: envBinary, folder: null });
  });

  it("lists an env engine that reports no version as broken", async () => {
    const envBinary = join(dir, "chrome");
    await writeFile(envBinary, "env engine");
    const store = await openEngineStore({
      dir: storeDir,
      envEnginePath: envBinary,
      releaseMajors: MAJORS,
      fakeWhenEmpty: true,
      readVersion: async () => {
        throw new Error("exit code 127");
      },
    });
    expect(store.list()).toEqual([expect.objectContaining({ source: "env", condition: "broken" })]);
    expect(store.list()[0]!.problem).toMatch(/exit code 127/);
    expect(store.latest()).toBeNull();
  });

  it("registers a fake engine per release major when no real engine exists", async () => {
    const store = await openEngineStore({ dir: storeDir, releaseMajors: MAJORS, fakeWhenEmpty: true });
    expect(store.list().map(({ version, path, condition }) => ({ version, path, condition }))).toEqual([
      { version: "152.0.7977.54", path: null, condition: "ok" },
      { version: "141.0.7390.54", path: null, condition: "ok" },
    ]);
    const empty = await openEngineStore({ dir: storeDir, releaseMajors: MAJORS, fakeWhenEmpty: false });
    expect(empty.list()).toEqual([]);
  });

  it("sees an installed engine after a rescan and deletes a removed one", async () => {
    const store = await openEngineStore({ dir: storeDir, releaseMajors: MAJORS, fakeWhenEmpty: false });
    await installTestEngine(storeDir, "141.0.7390.54");
    await installTestEngine(storeDir, "152.0.7977.54");
    expect((await store.rescan()).map((engine) => engine.version)).toEqual(["152.0.7977.54", "141.0.7390.54"]);

    await store.remove("141.0.7390.54");
    expect(await readdir(storeDir)).toEqual(["152.0.7977.54"]);
    expect(store.list().map((engine) => engine.version)).toEqual(["152.0.7977.54"]);
  });

  it("refuses to remove the env engine or a fake engine", async () => {
    const fake = await openEngineStore({ dir: storeDir, releaseMajors: MAJORS, fakeWhenEmpty: true });
    await expect(fake.remove("152.0.7977.54")).rejects.toMatchObject({ statusCode: 409, code: "engine_not_removable" });
    await expect(fake.remove("9.9.9.9")).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe("resolveLaunchEngine", () => {
  it("resolves Latest to the newest major and a pin to its major", async () => {
    const store = await openEngineStore({ dir: storeDir, releaseMajors: MAJORS, fakeWhenEmpty: true });
    expect(resolveLaunchEngine(store, null).version).toBe("152.0.7977.54");
    expect(resolveLaunchEngine(store, 141).version).toBe("141.0.7390.54");
  });

  it("refuses a pin to a major that is not installed with 422 and the install command", async () => {
    const store = await openEngineStore({ dir: storeDir, releaseMajors: MAJORS, fakeWhenEmpty: true });
    let refusal: HttpError | undefined;
    try {
      resolveLaunchEngine(store, 158);
    } catch (error) {
      refusal = error as HttpError;
    }
    expect(refusal).toMatchObject({
      statusCode: 422,
      code: "engine_not_installed",
      fields: { major: 158, install: "tools/engine-install.sh 158" },
    });
  });
});

describe("parseEngineManifest", () => {
  const valid = {
    version: "158.0.8127.36",
    major: 158,
    target: "linux-x64",
    binary: "chrome",
    sha256: "a".repeat(64),
    commit: "abc123",
    stableDate: "2026-11-17",
    nextStableDate: "2026-12-08",
    checks: { "verify-spoof": "pass" },
  };

  it("reads every field of spec 2.7", () => {
    expect(parseEngineManifest(valid, "158.0.8127.36")).toEqual(valid);
  });

  it("names each invalid field", () => {
    expect(() =>
      parseEngineManifest({ ...valid, major: 157, binary: "../chrome", sha256: "xyz", nextStableDate: undefined }, "158.0.8127.36"),
    ).toThrow(/major 157 differs from version 158\.0\.8127\.36.*binary "\.\.\/chrome".*sha256 "xyz".*nextStableDate/);
    expect(() => parseEngineManifest(valid, "158.0.8127.37")).toThrow(/differs from the folder name 158\.0\.8127\.37/);
  });
});
