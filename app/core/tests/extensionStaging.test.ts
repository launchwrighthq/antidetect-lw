// The staging area and its 1-hour expiry (profile-extensions spec 2.4, R6).

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdir, mkdtemp, readdir, readFile, rm, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createStagingArea } from "../src/extensionStaging.ts";

let root: string;
let clock: number;
const now = () => clock;

beforeEach(async () => {
  root = join(await mkdtemp(join(tmpdir(), "antidetect-staging-test-")), ".staging");
  clock = 1_800_000_000_000;
});
afterEach(async () => {
  await rm(join(root, ".."), { recursive: true, force: true });
});

describe("createStagingArea", () => {
  it("creates a stage with createdAt in stage.json and merges metadata", async () => {
    const staging = createStagingArea({ root, now });
    const stage = await staging.create();
    expect(stage.dir).toBe(join(root, stage.stageId));
    expect(stage.packageDir).toBe(join(root, stage.stageId, "package"));
    await staging.writeMeta(stage.stageId, { a: 1 });
    await staging.writeMeta(stage.stageId, { b: 2 });
    const onDisk = JSON.parse(await readFile(join(stage.dir, "stage.json"), "utf8")) as unknown;
    expect(onDisk).toEqual({ stageId: stage.stageId, createdAt: clock, meta: { a: 1, b: 2 } });
    expect(await staging.read(stage.stageId)).toMatchObject({ createdAt: clock, meta: { a: 1, b: 2 } });
  });

  it("lets a second staging area on the same root read the stage", async () => {
    const stage = await createStagingArea({ root, now }).create();
    expect((await createStagingArea({ root, now }).read(stage.stageId))?.stageId).toBe(stage.stageId);
  });

  it("removes a stage on remove", async () => {
    const staging = createStagingArea({ root, now });
    const stage = await staging.create();
    await staging.remove(stage.stageId);
    expect(await staging.read(stage.stageId)).toBeNull();
    expect(await readdir(root)).toEqual([]);
  });

  it("refuses a stage id that is no UUID", async () => {
    const staging = createStagingArea({ root, now });
    await staging.create();
    expect(await staging.read("../..")).toBeNull();
    await staging.remove("..");
    expect((await readdir(root)).length).toBe(1);
    await expect(staging.writeMeta("../x", {})).rejects.toThrow(/No stage/);
  });

  it("has a stage gone after 1 hour (R6)", async () => {
    const staging = createStagingArea({ root, now });
    const old = await staging.create();
    clock += 30 * 60_000;
    const fresh = await staging.create();
    clock += 30 * 60_000 - 1;
    expect(await staging.sweep()).toEqual([]);
    expect(await staging.read(old.stageId)).not.toBeNull();

    clock += 1;
    expect(await staging.sweep()).toEqual([old.stageId]);
    expect(await staging.read(old.stageId)).toBeNull();
    expect(await readdir(root)).toEqual([fresh.stageId]);
  });

  it("reads an expired stage as gone before any sweep", async () => {
    const staging = createStagingArea({ root, now });
    const stage = await staging.create();
    clock += 3_600_000;
    expect(await staging.read(stage.stageId)).toBeNull();
    expect(await readdir(root)).toEqual([]);
  });

  it("sweeps a stage folder with no stage.json by its folder age", async () => {
    const staging = createStagingArea({ root, now: Date.now });
    const orphan = join(root, "00000000-0000-4000-8000-000000000000");
    await mkdir(orphan, { recursive: true });
    const twoHoursAgo = new Date(Date.now() - 2 * 3_600_000);
    await utimes(orphan, twoHoursAgo, twoHoursAgo);
    expect(await staging.sweep()).toEqual(["00000000-0000-4000-8000-000000000000"]);
  });

  it("sweeps nothing when the root does not exist yet", async () => {
    expect(await createStagingArea({ root: join(root, "missing"), now }).sweep()).toEqual([]);
  });
});
