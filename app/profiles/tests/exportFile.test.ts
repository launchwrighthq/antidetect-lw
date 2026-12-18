import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createReadStream } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  extractProfileArchive,
  openDatabase,
  ProfileNotFoundError,
  SqliteProfileStore,
  type ArchiveKey,
  type Db,
} from "../src/index.ts";

let tmp: string;
let db: Db;
let store: SqliteProfileStore;
const passphrase = "a long export passphrase";
const key: ArchiveKey = { kind: "passphrase", passphrase };

beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), "profiles-export-"));
  db = openDatabase(join(tmp, "app.db"));
  store = new SqliteProfileStore({ db, dataRoot: tmp });
});

afterEach(async () => {
  db.close();
  await rm(tmp, { recursive: true, force: true });
});

describe("exportProfile", () => {
  it("writes archive format 2 of the profile's user-data-dir with progress", async () => {
    const profile = await store.create({ name: "export-me", deviceProfileId: "dev-1" });
    await mkdir(join(profile.userDataDir, "Default"));
    await writeFile(join(profile.userDataDir, "Default", "Bookmarks"), "bookmarks");
    await mkdir(join(profile.userDataDir, "Default", "Cache"));
    await writeFile(join(profile.userDataDir, "Default", "Cache", "data_0"), "cache");
    const dest = join(tmp, "export-me.adprofile");
    const progress: Array<[number, number]> = [];

    const path = await store.exportProfile(profile.id, dest, {
      key,
      manifest: { profile: { id: profile.id } },
      secrets: { "proxy/1/password": "pw" },
      cookies: [{ name: "sid" }],
      onProgress: (done, total) => progress.push([done, total]),
    });

    expect(path).toBe(dest);
    expect(progress.at(-1)).toEqual([9, 9]);
    const staging = join(tmp, "staging");
    const result = await extractProfileArchive(createReadStream(dest), () => key, staging);
    expect(result.manifest).toEqual({ profile: { id: profile.id } });
    expect(result.secrets).toEqual({ "proxy/1/password": "pw" });
    expect(result.cookies).toEqual([{ name: "sid" }]);
    expect(await readdir(join(staging, "Default"))).toEqual(["Bookmarks"]);
  });

  it("keeps the passphrase out of the archive bytes", async () => {
    const profile = await store.create({ name: "secret", deviceProfileId: "dev-1" });
    const dest = join(tmp, "secret.adprofile");
    await store.exportProfile(profile.id, dest, { key, manifest: {}, secrets: null, cookies: [] });
    expect((await readFile(dest)).includes(Buffer.from(passphrase))).toBe(false);
  });

  it("refuses an unknown profile", async () => {
    await expect(
      store.exportProfile("missing", join(tmp, "x.adprofile"), { key, manifest: {}, secrets: null, cookies: [] }),
    ).rejects.toBeInstanceOf(ProfileNotFoundError);
  });
});
