// The Trash check of organisation spec 3.3 over real stores: a move to the
// trash keeps the user-data-dir and a cookies file, hides the profile from the
// live list, and a restore brings it back unchanged. Empty trash purges.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDatabase, SqliteProfileStore, type BrowserProfile, type Db } from "@antidetect/profiles";
import { createInMemoryKeychain } from "@antidetect/proxy";
import { ProxyStore } from "../src/proxyStore.ts";
import { emptyTrash, moveToTrash, restoreFromTrash, type TrashDeps } from "../src/trashLifecycle.ts";
import { HttpError } from "../src/errors.ts";

describe("trash lifecycle", () => {
  let dir: string;
  let db: Db;
  let profiles: SqliteProfileStore;
  let proxyStore: ProxyStore;
  let calls: string[];
  let busy: Set<string>;
  let tagCount = 0;

  function deps(): TrashDeps {
    return {
      profiles,
      proxyStore,
      proxyLeases: {
        forget: async (profileId) => {
          calls.push(`forget ${profileId}`);
        },
      },
      proxyRuleRecords: { removeAll: async () => {}, forgetLeases: async () => {} },
      sessions: {
        stop: async (profileId) => {
          calls.push(`stop ${profileId}`);
        },
        whileIdle: async (profileId, work) => {
          if (busy.has(profileId)) return false;
          await work();
          return true;
        },
      },
      removeWindowIcon: async (profileId) => {
        calls.push(`icon ${profileId}`);
      },
    };
  }

  async function stored(id: string): Promise<BrowserProfile> {
    const profile = await profiles.get(id);
    if (!profile) throw new Error(`no profile ${id}`);
    return profile;
  }

  async function profileWithCookies(): Promise<{ id: string; cookies: string; proxyId: string }> {
    const proxyId = await proxyStore.create({ type: "HTTP", host: "203.0.113.9", port: 8080, password: "fake-secret" });
    const tag = await profiles.createTag({ name: `tag-${(tagCount += 1)}` });
    const profile = await profiles.create({ name: "Shopper", deviceProfileId: "dev-1", proxyId, tagIds: [tag.id] });
    await mkdir(join(profile.userDataDir, "Default"), { recursive: true });
    const cookies = join(profile.userDataDir, "Default", "Cookies");
    await writeFile(cookies, "fake cookie database");
    return { id: profile.id, cookies, proxyId };
  }

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-trash-"));
    db = openDatabase(join(dir, "app.db"));
    profiles = new SqliteProfileStore({ db, dataRoot: dir });
    proxyStore = new ProxyStore(db, createInMemoryKeychain());
    calls = [];
    busy = new Set();
  });

  afterEach(async () => {
    db.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("keeps the folder and the cookies file, hides the profile, and restores it unchanged", async () => {
    const created = await profileWithCookies();
    db.prepare("INSERT INTO profile_options (profile_id, locale) VALUES (?, 'en-US')").run(created.id);
    const before = await profiles.get(created.id);

    const trashed = await moveToTrash(deps(), await stored(created.id));
    expect(trashed.deletedAt).toBeDefined();
    expect(calls).toEqual([`stop ${created.id}`, `forget ${created.id}`]);
    expect((await profiles.list()).map((profile) => profile.id)).toEqual([]);
    expect((await profiles.list({ trashed: true })).map((profile) => profile.id)).toEqual([created.id]);
    expect(await readFile(created.cookies, "utf8")).toBe("fake cookie database");
    expect(proxyStore.getRow(created.proxyId)).not.toBeNull();

    const restored = await restoreFromTrash(deps(), created.id);
    expect(restored).toEqual(before);
    expect(await readFile(created.cookies, "utf8")).toBe("fake cookie database");
    expect(db.prepare("SELECT locale FROM profile_options WHERE profile_id = ?").get(created.id)).toEqual({
      locale: "en-US",
    });
  });

  it("keeps the first deletion time on a second move to the trash", async () => {
    const created = await profileWithCookies();
    await profiles.setDeletedAt(created.id, "2026-11-01T00:00:00.000Z");
    expect((await moveToTrash(deps(), await stored(created.id))).deletedAt).toBe("2026-11-01T00:00:00.000Z");
    expect(calls).toEqual([]);
  });

  it("refuses to restore a live profile with not_in_trash and an unknown id with 404", async () => {
    const created = await profileWithCookies();
    const refused = restoreFromTrash(deps(), created.id);
    await expect(refused).rejects.toBeInstanceOf(HttpError);
    await expect(refused).rejects.toMatchObject({ statusCode: 409, code: "not_in_trash" });
    await expect(restoreFromTrash(deps(), "missing")).rejects.toMatchObject({ statusCode: 404 });
  });

  it("refuses a move to the trash while a launch holds the profile", async () => {
    const created = await profileWithCookies();
    busy.add(created.id);
    await expect(moveToTrash(deps(), await stored(created.id))).rejects.toMatchObject({ statusCode: 409 });
    expect((await profiles.get(created.id))?.deletedAt).toBeUndefined();
  });

  it("empties the trash, reports a busy profile, and leaves live profiles", async () => {
    const live = await profileWithCookies();
    const first = await profileWithCookies();
    const second = await profileWithCookies();
    await moveToTrash(deps(), await stored(first.id));
    await moveToTrash(deps(), await stored(second.id));
    busy.add(second.id);
    const folder = (await profiles.get(first.id))!.userDataDir;

    const result = await emptyTrash(deps());

    expect(result.purged).toBe(1);
    expect(result.failed.map((failure) => failure.id)).toEqual([second.id]);
    expect(await profiles.get(first.id)).toBeNull();
    await expect(stat(folder)).rejects.toMatchObject({ code: "ENOENT" });
    expect(await profiles.get(second.id)).not.toBeNull();
    expect(await profiles.get(live.id)).not.toBeNull();
    expect(calls).toContain(`icon ${first.id}`);
  });
});
