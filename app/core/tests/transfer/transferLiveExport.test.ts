// Live export: an export of a running profile copies it on the fake engine, the
// profile keeps running, and the manifest has live: true. The live job holds the
// profile against another transfer and not against a stop or a launch.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Cookie } from "@antidetect/contracts";
import { HttpError } from "../../src/errors.ts";
import type { ArchiveManifest } from "../../src/transfer/archiveManifest.ts";
import { toCookieJson } from "../../src/transfer/cookieJson.ts";
import { DEVICE_ID, PASSPHRASE, extractArchive, gatedWrites, openCore, openWorld, type TransferCore, type TransferWorld } from "./exportFixtures.ts";

let world: TransferWorld;

beforeEach(async () => {
  world = await openWorld();
});

afterEach(async () => {
  await world.close();
});

function byKey<T extends { domain: string; name: string }>(cookies: readonly T[]): T[] {
  return [...cookies].sort((a, b) => `${a.domain}|${a.name}`.localeCompare(`${b.domain}|${b.name}`));
}

async function refusal(promise: Promise<unknown>): Promise<HttpError> {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(HttpError);
  return error as HttpError;
}

async function launchWithCookies(core: TransferCore, name: string): Promise<{ id: string; userDataDir: string; jar: Cookie[] }> {
  const profile = await world.profiles.create({ name, deviceProfileId: DEVICE_ID });
  const session = await core.sessions.launch(profile.id, { display: "hidden" });
  await session.automation.navigate("https://shop.example/");
  const jar = await session.automation.getCookies();
  expect(jar.length).toBeGreaterThan(0);
  await mkdir(join(profile.userDataDir, "Default"), { recursive: true });
  return { id: profile.id, userDataDir: profile.userDataDir, jar };
}

describe("Live export", () => {
  it("exports a running profile from a copy with the jar cookies and live: true, and the profile keeps running", async () => {
    const core = openCore(world);
    const profile = await launchWithCookies(core, "Live Shop");
    // The copy cannot read this jar file: only the running read gives the cookies.
    await writeFile(join(profile.userDataDir, "Default", "Cookies"), "not a cookie file");
    await writeFile(join(profile.userDataDir, "Default", "History"), "history rows");

    const started = await core.exports.start(profile.id, { passphrase: PASSPHRASE });
    expect(started).toMatchObject({ kind: "export", state: "running" });
    const job = await core.exports.settled(started.id);

    expect(job).toMatchObject({ kind: "export", state: "done", error: null });
    expect(job.path!.startsWith(world.exportFolder)).toBe(true);
    expect(job.path).toMatch(/live-shop-\d{4}-\d{2}-\d{2}\.adprofile$/);
    expect(core.sessions.get(profile.id)).toBeDefined();
    const dir = await mkdtemp(join(world.dir, "extract-"));
    const archive = await extractArchive(job.path!, { kind: "passphrase", passphrase: PASSPHRASE }, dir);
    const manifest = archive.manifest as ArchiveManifest;
    expect(manifest.live).toBe(true);
    expect(manifest.keyKind).toBe("passphrase");
    expect(byKey(archive.cookies as Cookie[])).toEqual(toCookieJson(byKey(profile.jar)));
    expect(existsSync(join(dir, "Default", "History"))).toBe(true);
    expect(existsSync(join(world.exportFolder, ".staging"))).toBe(false);
    await core.sessions.stop(profile.id);
  }, 60_000);

  it("holds a live export against a second export and a backup, and lets a stop and a launch run", async () => {
    const gate = gatedWrites();
    const core = openCore(world, { wrapProfiles: gate.wrap });
    const profile = await launchWithCookies(core, "Held Live");

    const job = await core.exports.start(profile.id, { passphrase: PASSPHRASE });
    await expect.poll(() => core.jobs.getOrThrow(job.id).bytesTotal, { timeout: 10_000 }).toBeGreaterThan(0);
    const second = await refusal(core.exports.start(profile.id, { passphrase: PASSPHRASE }));
    expect([second.statusCode, second.code, second.fields]).toEqual([409, "profile_busy", { operation: "export" }]);
    const backup = await refusal(core.backups.startManual(profile.id));
    expect([backup.code, backup.fields]).toEqual(["profile_busy", { operation: "export" }]);

    await core.sessions.stop(profile.id);
    await core.sessions.launch(profile.id, { display: "hidden" });
    expect(core.jobs.getOrThrow(job.id).state).toBe("running");

    gate.release();
    expect((await core.exports.settled(job.id)).state).toBe("done");
    await core.sessions.stop(profile.id);
  }, 60_000);

  it("keeps the in-place export of a stopped profile, with no live mark", async () => {
    const core = openCore(world);
    const profile = await world.profiles.create({ name: "Stopped", deviceProfileId: DEVICE_ID });

    const job = await core.exports.settled((await core.exports.start(profile.id, { passphrase: PASSPHRASE })).id);
    expect(job.state).toBe("done");
    const archive = await extractArchive(job.path!, { kind: "passphrase", passphrase: PASSPHRASE }, await mkdtemp(join(world.dir, "extract-")));
    expect((archive.manifest as ArchiveManifest).live).toBe(false);
  }, 60_000);
});
