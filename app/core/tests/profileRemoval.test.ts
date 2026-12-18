// The delete of python-client spec 2.5 over real stores. A failed delete of an
// ephemeral profile logs the id and the folder and leaves the row, so the next
// sweep deletes it. A proxy row a clone still uses stays with its secret.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDatabase, SqliteProfileStore, type Db, type ProfileStore } from "@antidetect/profiles";
import { createInMemoryKeychain, type KeychainStore } from "@antidetect/proxy";
import {
  ProxyStore,
  removeEphemeralProfile,
  removeProfileData,
  sweepEphemeralProfiles,
  type ProfileRemovalDeps,
} from "../src/index.ts";

describe("profile removal", () => {
  let dir: string;
  let db: Db;
  let profiles: SqliteProfileStore;
  let keychain: KeychainStore;
  let proxyStore: ProxyStore;
  let forgotten: string[];

  function deps(store: ProfileStore = profiles): ProfileRemovalDeps {
    return {
      profiles: store,
      proxyStore,
      proxyLeases: {
        forget: async (profileId) => {
          forgotten.push(profileId);
        },
      },
      proxyRuleRecords: { removeAll: async () => {}, forgetLeases: async () => {} },
      sessions: {
        whileIdle: async (_profileId, work) => {
          await work();
          return true;
        },
      },
    };
  }

  async function withProxy(ephemeral: boolean): Promise<{ id: string; proxyId: string; userDataDir: string }> {
    const proxyId = await proxyStore.create({ type: "HTTP", host: "203.0.113.9", port: 8080, password: "fake-secret" });
    const profile = await profiles.create({ name: "P", deviceProfileId: "dev-1", proxyId, ephemeral });
    return { id: profile.id, proxyId, userDataDir: profile.userDataDir };
  }

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-removal-"));
    db = openDatabase(join(dir, "app.db"));
    profiles = new SqliteProfileStore({ db, dataRoot: dir });
    keychain = createInMemoryKeychain();
    proxyStore = new ProxyStore(db, keychain);
    forgotten = [];
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    db.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("logs a failed delete with the id and the folder, and the next sweep deletes the profile", async () => {
    const created = await withProxy(true);
    const failing: ProfileStore = Object.create(profiles) as ProfileStore;
    failing.remove = async () => {
      throw new Error("disk is read-only");
    };
    const log = vi.spyOn(process.stderr, "write").mockImplementation(() => true);

    await removeEphemeralProfile(deps(failing), created.id);
    const line = log.mock.calls.map(([text]) => String(text)).join("");
    expect(line).toContain(created.id);
    expect(line).toContain(created.userDataDir);
    expect(line).toContain("disk is read-only");
    expect((await profiles.get(created.id))?.ephemeral).toBe(true);

    await sweepEphemeralProfiles(deps());
    expect(await profiles.get(created.id)).toBeNull();
    await expect(stat(created.userDataDir)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("leaves a normal profile alone", async () => {
    const created = await withProxy(false);
    await removeEphemeralProfile(deps(), created.id);
    await sweepEphemeralProfiles(deps());
    expect(await profiles.get(created.id)).not.toBeNull();
    expect(forgotten).toEqual([]);
  });

  it("drops an unshared proxy with its secret and keeps one a clone still uses", async () => {
    const solo = await withProxy(true);
    await removeProfileData(deps(), (await profiles.get(solo.id))!);
    expect(proxyStore.getRow(solo.proxyId)).toBeNull();
    expect(await keychain.get(`proxy/${solo.proxyId}/password`)).toBeNull();
    expect(forgotten).toEqual([solo.id]);

    const source = await withProxy(true);
    const clone = await profiles.clone(source.id);
    expect(clone.ephemeral).toBeUndefined();
    await removeProfileData(deps(), (await profiles.get(source.id))!);
    expect(proxyStore.getRow(source.proxyId)).not.toBeNull();
    expect(await keychain.get(`proxy/${source.proxyId}/password`)).toBe("fake-secret");
  });

  it("keeps a proxy row that a trashed profile still uses (organisation spec 2.7)", async () => {
    const source = await withProxy(false);
    const trashed = await profiles.clone(source.id);
    await profiles.setDeletedAt(trashed.id, new Date().toISOString());
    await removeProfileData(deps(), (await profiles.get(source.id))!);
    expect(proxyStore.getRow(source.proxyId)).not.toBeNull();
    expect(await keychain.get(`proxy/${source.proxyId}/password`)).toBe("fake-secret");
  });
});
