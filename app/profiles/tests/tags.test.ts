// The Tags check of organisation spec 3.3 at store level, and the tag rules of
// spec 2.3: unique names without regard to case, 0 to 100 tags per profile, a
// rename on every tagged profile, and a delete that changes nothing else.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PROFILE_PALETTE } from "@antidetect/contracts";
import {
  InvalidTagError,
  openDatabase,
  SqliteProfileStore,
  TagExistsError,
  TagNotFoundError,
  TooManyTagsError,
  UnknownTagError,
  type Db,
} from "../src/index.ts";

let dir: string;
let db: Db;
let store: SqliteProfileStore;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "antidetect-tags-"));
  db = openDatabase(join(dir, "app.db"));
  store = new SqliteProfileStore({ db, dataRoot: dir });
});

afterEach(async () => {
  db.close();
  await rm(dir, { recursive: true, force: true });
});

describe("tags", () => {
  it("refuses a second tag named ADS next to ads with tag_exists", async () => {
    await store.createTag({ name: "ads" });
    const refused = store.createTag({ name: " ADS " });
    await expect(refused).rejects.toBeInstanceOf(TagExistsError);
    await expect(refused).rejects.toMatchObject({ code: "tag_exists", httpStatus: 409 });
    const other = await store.createTag({ name: "shop" });
    await expect(store.updateTag(other.id, { name: "Ads" })).rejects.toBeInstanceOf(TagExistsError);
  });

  it("takes the next palette color, trims the name and checks the color", async () => {
    const first = await store.createTag({ name: "  one  " });
    const second = await store.createTag({ name: "two" });
    expect(first).toMatchObject({ name: "one", color: PROFILE_PALETTE[0], count: 0 });
    expect(second.color).toBe(PROFILE_PALETTE[1]);
    expect((await store.createTag({ name: "three", color: "#123abc" })).color).toBe("#123abc");
    await expect(store.createTag({ name: "bad", color: "red" })).rejects.toBeInstanceOf(InvalidTagError);
    await expect(store.createTag({ name: "   " })).rejects.toBeInstanceOf(InvalidTagError);
    await expect(store.createTag({ name: "x".repeat(33) })).rejects.toMatchObject({ code: "invalid_tag" });
  });

  it("shows a rename and a recolor on every tagged profile", async () => {
    const tag = await store.createTag({ name: "ads" });
    const a = await store.create({ name: "A", deviceProfileId: "dev-1", tagIds: [tag.id] });
    const b = await store.create({ name: "B", deviceProfileId: "dev-1" });
    await store.setProfileTags(b.id, [tag.id]);
    await store.updateTag(tag.id, { name: "paid-ads", color: "#00AA00" });
    for (const id of [a.id, b.id]) {
      expect((await store.get(id))?.tags).toEqual([{ id: tag.id, name: "paid-ads", color: "#00AA00" }]);
    }
    expect((await store.listTags()).map((record) => record.count)).toEqual([2]);
  });

  it("removes a deleted tag from every profile and changes nothing else", async () => {
    const ads = await store.createTag({ name: "ads" });
    const keep = await store.createTag({ name: "keep" });
    const profile = await store.create({ name: "A", deviceProfileId: "dev-1", notes: "n", tagIds: [ads.id, keep.id] });
    const trashed = await store.create({ name: "T", deviceProfileId: "dev-1", tagIds: [ads.id] });
    await store.setDeletedAt(trashed.id, "2026-11-20T00:00:00.000Z");
    const before = await store.get(profile.id);

    await store.removeTag(ads.id);

    expect(await store.get(profile.id)).toEqual({ ...before, tags: [{ id: keep.id, name: "keep", color: keep.color }] });
    expect((await store.get(trashed.id))?.tags).toEqual([]);
    await expect(store.removeTag(ads.id)).rejects.toBeInstanceOf(TagNotFoundError);
  });

  it("refuses a 101st tag and an unknown tag id, and keeps the old set", async () => {
    const tags = [];
    for (let index = 0; index < 101; index += 1) tags.push(await store.createTag({ name: `t${index}` }));
    const profile = await store.create({ name: "A", deviceProfileId: "dev-1" });
    await store.setProfileTags(
      profile.id,
      tags.slice(0, 100).map((tag) => tag.id),
    );
    expect((await store.get(profile.id))?.tags).toHaveLength(100);

    const tooMany = store.setProfileTags(
      profile.id,
      tags.map((tag) => tag.id),
    );
    await expect(tooMany).rejects.toMatchObject({ code: "too_many_tags", httpStatus: 422 });
    await expect(store.setProfileTags(profile.id, ["nope"])).rejects.toBeInstanceOf(UnknownTagError);
    await expect(
      store.create({ name: "B", deviceProfileId: "dev-1", tagIds: tags.map((tag) => tag.id) }),
    ).rejects.toBeInstanceOf(TooManyTagsError);
    await expect(store.assignTag(tags[100]!.id, [profile.id], "add")).rejects.toBeInstanceOf(TooManyTagsError);
    expect((await store.get(profile.id))?.tags).toHaveLength(100);
    expect((await store.list()).map((listed) => listed.name)).toEqual(["A"]);
  });

  it("lists tags by name with counts of live profiles only", async () => {
    const zeta = await store.createTag({ name: "zeta" });
    const alpha = await store.createTag({ name: "Alpha" });
    await store.create({ name: "A", deviceProfileId: "dev-1", tagIds: [zeta.id, alpha.id] });
    const trashed = await store.create({ name: "T", deviceProfileId: "dev-1", tagIds: [zeta.id] });
    await store.setDeletedAt(trashed.id, new Date().toISOString());
    expect((await store.listTags()).map(({ name, count }) => ({ name, count }))).toEqual([
      { name: "Alpha", count: 1 },
      { name: "zeta", count: 1 },
    ]);
    expect((await store.list())[0]?.tags?.map((tag) => tag.name)).toEqual(["Alpha", "zeta"]);
  });

  it("adds and removes one tag on many profiles in one transaction", async () => {
    const tag = await store.createTag({ name: "bulk" });
    const a = await store.create({ name: "A", deviceProfileId: "dev-1" });
    const b = await store.create({ name: "B", deviceProfileId: "dev-1", tagIds: [tag.id] });
    expect(await store.assignTag(tag.id, [a.id, b.id], "add")).toBe(1);
    expect((await store.listTags())[0]?.count).toBe(2);
    await expect(store.assignTag(tag.id, [a.id, "missing"], "remove")).rejects.toThrow(/missing/);
    expect((await store.get(a.id))?.tags).toHaveLength(1);
    expect(await store.assignTag(tag.id, [a.id, b.id], "remove")).toBe(2);
    expect((await store.listTags())[0]?.count).toBe(0);
  });

  it("copies the tags to a clone", async () => {
    const tag = await store.createTag({ name: "ads" });
    const source = await store.create({ name: "A", deviceProfileId: "dev-1", tagIds: [tag.id] });
    const clone = await store.clone(source.id);
    expect(clone.tags).toEqual([{ id: tag.id, name: "ads", color: tag.color }]);
  });
});
