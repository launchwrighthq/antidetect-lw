// The port that bulk-actions batches use for tags and start pages (bulk-actions D16),
// over the real profile and options stores.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDatabase, SqliteProfileStore, type Db } from "@antidetect/profiles";
import { HttpError } from "../src/errors.ts";
import { organisationPort } from "../src/organisationPort.ts";
import { ProfileOptionsStore } from "../src/profileOptionsStore.ts";

let dir: string;
let db: Db;
let profiles: SqliteProfileStore;
let options: ProfileOptionsStore;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "antidetect-port-"));
  db = openDatabase(join(dir, "app.db"));
  profiles = new SqliteProfileStore({ db, dataRoot: dir });
  options = new ProfileOptionsStore(db);
});

afterEach(async () => {
  db.close();
  await rm(dir, { recursive: true, force: true });
});

describe("organisationPort", () => {
  it("creates a tag and adds it to a profile, then removes it", async () => {
    const port = organisationPort(profiles, options);
    const profile = await profiles.create({ name: "Bulk", deviceProfileId: "dev-desktop" });
    const tag = await port.createTag({ name: "ads" });
    expect((await port.listTags()).map((entry) => entry.name)).toEqual(["ads"]);

    expect(await port.assignTag(tag.id, [profile.id], "add")).toBe(1);
    expect((await profiles.get(profile.id))!.tags!.map((entry) => entry.name)).toEqual(["ads"]);
    await port.assignTag(tag.id, [profile.id], "remove");
    expect((await profiles.get(profile.id))!.tags).toEqual([]);
  });

  it("stores checked start pages and refuses a bad one", async () => {
    const port = organisationPort(profiles, options);
    const profile = await profiles.create({ name: "Pages", deviceProfileId: "dev-desktop" });
    await port.writeStartPages(profile.id, ["example.com"]);
    expect(options.get(profile.id).startPages).toEqual(["https://example.com/"]);
    await expect(port.writeStartPages(profile.id, ["javascript:alert(1)"])).rejects.toBeInstanceOf(HttpError);
  });
});
