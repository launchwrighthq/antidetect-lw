// The Custom status check of organisation spec 3.3 at store level, and the list
// rules of spec 2.4: add, rename, recolor, reorder, and delete with a replacement.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  InvalidStatusError,
  LastStatusError,
  openDatabase,
  OrderMismatchError,
  SqliteProfileStore,
  StatusExistsError,
  StatusInUseError,
  StatusNotFoundError,
  UnknownStatusError,
  type Db,
} from "../src/index.ts";

let dir: string;
let db: Db;
let store: SqliteProfileStore;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "antidetect-statuses-"));
  db = openDatabase(join(dir, "app.db"));
  store = new SqliteProfileStore({ db, dataRoot: dir });
});

afterEach(async () => {
  db.close();
  await rm(dir, { recursive: true, force: true });
});

const SEED_IDS = ["new", "warming", "active", "flagged", "retired"];

describe("status labels", () => {
  it("saves Banned on a profile and moves it to Active on delete with replaceWith", async () => {
    const banned = await store.createStatus({ name: "Banned", color: "#111111" });
    expect(banned).toMatchObject({ name: "Banned", position: 5, count: 0 });
    const profile = await store.create({ name: "A", deviceProfileId: "dev-1" });
    const trashed = await store.create({ name: "T", deviceProfileId: "dev-1", status: banned.id });
    await store.setDeletedAt(trashed.id, new Date().toISOString());
    expect((await store.update(profile.id, { status: banned.id })).status).toBe(banned.id);

    const inUse = store.removeStatus(banned.id);
    await expect(inUse).rejects.toBeInstanceOf(StatusInUseError);
    await expect(inUse).rejects.toMatchObject({ code: "status_in_use", httpStatus: 409, count: 2 });

    await store.removeStatus(banned.id, "active");
    expect((await store.get(profile.id))?.status).toBe("active");
    expect((await store.get(trashed.id))?.status).toBe("active");
    expect((await store.listStatuses()).map((status) => status.id)).toEqual(SEED_IDS);
  });

  it("deletes an unused status with no replaceWith and renumbers the list", async () => {
    await store.removeStatus("warming");
    expect((await store.listStatuses()).map(({ id, position }) => [id, position])).toEqual([
      ["new", 0],
      ["active", 1],
      ["flagged", 2],
      ["retired", 3],
    ]);
    await expect(store.removeStatus("warming")).rejects.toBeInstanceOf(StatusNotFoundError);
    await expect(store.removeStatus("new", "warming")).rejects.toBeInstanceOf(UnknownStatusError);
  });

  it("refuses to delete the last status", async () => {
    for (const id of SEED_IDS.slice(1)) await store.removeStatus(id);
    await expect(store.removeStatus("new")).rejects.toBeInstanceOf(LastStatusError);
    await expect(store.removeStatus("new")).rejects.toMatchObject({ code: "last_status", httpStatus: 409 });
  });

  it("reorders only by the exact current set", async () => {
    const reordered = await store.reorderStatuses(["retired", "flagged", "active", "warming", "new"]);
    expect(reordered.map((status) => status.id)).toEqual(["retired", "flagged", "active", "warming", "new"]);
    expect((await store.create({ name: "A", deviceProfileId: "dev-1" })).status).toBe("retired");
    for (const ids of [SEED_IDS.slice(1), [...SEED_IDS, "other"], ["new", "new", "active", "flagged", "retired"]]) {
      const refused = store.reorderStatuses(ids);
      await expect(refused).rejects.toBeInstanceOf(OrderMismatchError);
      await expect(refused).rejects.toMatchObject({ code: "order_mismatch", httpStatus: 422 });
    }
  });

  it("renames and recolors, and refuses a taken name without regard to case", async () => {
    const updated = await store.updateStatus("new", { name: "Fresh", color: "#ABCDEF" });
    expect(updated).toMatchObject({ id: "new", name: "Fresh", color: "#ABCDEF", position: 0 });
    await expect(store.updateStatus("warming", { name: "fresh" })).rejects.toBeInstanceOf(StatusExistsError);
    await expect(store.createStatus({ name: "ACTIVE", color: "#000000" })).rejects.toMatchObject({
      code: "status_exists",
    });
    await expect(store.updateStatus("missing", { name: "x" })).rejects.toBeInstanceOf(StatusNotFoundError);
    await expect(store.createStatus({ name: "x".repeat(25), color: "#000000" })).rejects.toBeInstanceOf(
      InvalidStatusError,
    );
    await expect(store.createStatus({ name: "Ok", color: "blue" })).rejects.toBeInstanceOf(InvalidStatusError);
  });

  it("holds at most 30 statuses", async () => {
    for (let index = 0; index < 25; index += 1) await store.createStatus({ name: `s${index}`, color: "#000000" });
    await expect(store.createStatus({ name: "one too many", color: "#000000" })).rejects.toBeInstanceOf(
      InvalidStatusError,
    );
    expect(await store.listStatuses()).toHaveLength(30);
  });

  it("refuses an unknown status on update and create with unknown_status", async () => {
    const profile = await store.create({ name: "A", deviceProfileId: "dev-1" });
    await expect(store.update(profile.id, { status: "banned" })).rejects.toMatchObject({
      code: "unknown_status",
      httpStatus: 422,
    });
    await expect(store.create({ name: "B", deviceProfileId: "dev-1", status: "banned" })).rejects.toBeInstanceOf(
      UnknownStatusError,
    );
    expect((await store.get(profile.id))?.status).toBe("new");
  });

  it("counts live profiles only", async () => {
    await store.create({ name: "A", deviceProfileId: "dev-1" });
    const trashed = await store.create({ name: "T", deviceProfileId: "dev-1" });
    await store.setDeletedAt(trashed.id, new Date().toISOString());
    expect((await store.listStatuses())[0]).toMatchObject({ id: "new", count: 1 });
  });
});
