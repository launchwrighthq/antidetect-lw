// The source folder of exportProfile (live-backup spec 2.2, step 5): a live
// backup archives a staging copy in place of the user-data-dir.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createReadStream } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { extractProfileArchive, listKeptFiles, openDatabase, SqliteProfileStore, type ArchiveKey, type Db } from "../src/index.ts";

let tmp: string;
let db: Db;
let store: SqliteProfileStore;
const key: ArchiveKey = { kind: "passphrase", passphrase: "a long export passphrase" };

beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), "profiles-source-"));
  db = openDatabase(join(tmp, "app.db"));
  store = new SqliteProfileStore({ db, dataRoot: tmp });
});

afterEach(async () => {
  db.close();
  await rm(tmp, { recursive: true, force: true });
});

describe("exportProfile with a source folder", () => {
  it("archives the source folder and leaves the user-data-dir out", async () => {
    const profile = await store.create({ name: "live", deviceProfileId: "dev-1" });
    await mkdir(join(profile.userDataDir, "Default"), { recursive: true });
    await writeFile(join(profile.userDataDir, "Default", "Bookmarks"), "live folder");
    const copy = join(tmp, "staging-copy");
    await mkdir(join(copy, "Default"), { recursive: true });
    await writeFile(join(copy, "Default", "Bookmarks"), "staging copy");
    await writeFile(join(copy, "Default", "History"), "rows");
    const dest = join(tmp, "live.adbackup");

    await store.exportProfile(profile.id, dest, { key, manifest: {}, secrets: null, cookies: [], sourceDir: copy });

    const out = join(tmp, "out");
    await extractProfileArchive(createReadStream(dest), () => key, out);
    expect((await readdir(join(out, "Default"))).sort()).toEqual(["Bookmarks", "History"]);
    expect(await readFile(join(out, "Default", "Bookmarks"), "utf8")).toBe("staging copy");
  });

  it("still refuses a missing root folder", async () => {
    await expect(listKeptFiles(join(tmp, "missing"))).rejects.toMatchObject({ code: "ENOENT" });
  });
});
