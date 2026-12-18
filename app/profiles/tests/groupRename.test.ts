// Group rename in the store (group-rename spec 2.2, 3.3).

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  openDatabase,
  SqliteProfileStore,
  GroupNameTakenError,
  GroupNotFoundError,
  InvalidGroupNameError,
  type Db,
} from "../src/index.ts";

let tmp: string;
let db: Db;
let store: SqliteProfileStore;

beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), "group-rename-test-"));
  db = openDatabase(join(tmp, "app.db"));
  store = new SqliteProfileStore({ db, dataRoot: tmp });
});

afterEach(async () => {
  db.close();
  await rm(tmp, { recursive: true, force: true });
});

describe("renameGroup", () => {
  it("keeps the id, the default mark and the profiles, and trims the name", async () => {
    const group = await store.createGroup({ name: "Travel" });
    await store.setGroupDefault(group.id, true);
    const profile = await store.create({ name: "p", deviceProfileId: "dev-1", groupId: group.id });

    const renamed = await store.renameGroup(group.id, "  Travel 2 ");
    expect(renamed).toMatchObject({ id: group.id, name: "Travel 2", isDefault: true });
    expect((await store.listGroups()).map((g) => g.name)).toEqual(["Travel 2"]);
    expect((await store.get(profile.id))?.groupId).toBe(group.id);
  });

  it("accepts the same name in another case and stores the new case", async () => {
    const group = await store.createGroup({ name: "travel" });
    expect((await store.renameGroup(group.id, "Travel")).name).toBe("Travel");
  });

  it("refuses an empty and a blank name with group_name_required", async () => {
    const group = await store.createGroup({ name: "Travel" });
    for (const name of ["", "   "]) {
      const error = await store.renameGroup(group.id, name).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(InvalidGroupNameError);
      expect(error).toMatchObject({ code: "group_name_required", httpStatus: 422 });
    }
  });

  it("refuses a name over 64 characters after the trim with group_name_too_long", async () => {
    const group = await store.createGroup({ name: "Travel" });
    await expect(store.renameGroup(group.id, ` ${"a".repeat(64)} `)).resolves.toMatchObject({ name: "a".repeat(64) });
    const error = await store.renameGroup(group.id, "a".repeat(65)).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: "group_name_too_long", httpStatus: 422 });
  });

  it("refuses the trimmed, case-folded name of another group with group_name_taken", async () => {
    await store.createGroup({ name: "Shopping " });
    const group = await store.createGroup({ name: "Travel" });
    const error = await store.renameGroup(group.id, " SHOPPING").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(GroupNameTakenError);
    expect(error).toMatchObject({ code: "group_name_taken", httpStatus: 409, groupName: "SHOPPING" });
    expect((await store.listGroups()).find((g) => g.id === group.id)?.name).toBe("Travel");
  });

  it("throws GroupNotFoundError on an unknown id", async () => {
    await expect(store.renameGroup("missing", "Any")).rejects.toBeInstanceOf(GroupNotFoundError);
  });
});
