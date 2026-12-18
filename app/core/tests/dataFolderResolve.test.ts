// The data folder as main.ts resolves it (public open-source spec 3.3 folder move, R3),
// under a temp HOME: homedir() and ANTIDETECT_DATA_DIR come from the environment.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdir, mkdtemp, readdir, rm, stat } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { openDatabase, SqliteProfileStore } from "@antidetect/profiles";
import { DATA_FOLDER_NAME, OLD_DATA_FOLDER_NAME } from "../src/dataFolderMove.ts";
import { resolveDataDir } from "../src/dataFolderResolve.ts";

let home: string;
let lines: string[];

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "antidetect-home-test-"));
  vi.stubEnv("HOME", home);
  vi.stubEnv("USERPROFILE", home);
  vi.stubEnv("ANTIDETECT_DATA_DIR", undefined);
  lines = [];
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(home, { recursive: true, force: true });
});

function resolveAsMainDoes(): Promise<string> {
  return resolveDataDir(homedir(), process.env.ANTIDETECT_DATA_DIR, (line) => lines.push(line));
}

async function seedOldFolder(names: string[]): Promise<string[]> {
  const oldDir = join(home, OLD_DATA_FOLDER_NAME);
  await mkdir(oldDir);
  const db = openDatabase(join(oldDir, "app.db"));
  const profiles = new SqliteProfileStore({ db, dataRoot: oldDir });
  const ids: string[] = [];
  for (const name of names) ids.push((await profiles.create({ name, deviceProfileId: `dev-${name}` })).id);
  db.close();
  return ids;
}

describe("resolveDataDir as main.ts wires it", () => {
  it("moves the old folder to the new one and repoints every profile path", async () => {
    expect(homedir()).toBe(home);
    const ids = await seedOldFolder(["alpha", "beta"]);
    const newDir = join(home, DATA_FOLDER_NAME);

    expect(await resolveAsMainDoes()).toBe(newDir);

    expect(await readdir(home)).toEqual([DATA_FOLDER_NAME]);
    const db = openDatabase(join(newDir, "app.db"));
    const store = new SqliteProfileStore({ db, dataRoot: newDir });
    const listed = await store.list();
    expect(listed.map((profile) => profile.name).sort()).toEqual(["alpha", "beta"]);
    for (const id of ids) {
      const userDataDir = (await store.get(id))!.userDataDir;
      expect(userDataDir).toBe(join(newDir, "user-data", id));
      expect((await stat(userDataDir)).isDirectory()).toBe(true);
    }
    db.close();
    expect(lines).toEqual([
      `data folder: moved ${join(home, OLD_DATA_FOLDER_NAME)} to ${newDir}`,
      `data folder: 2 app.db paths now name ${newDir}`,
    ]);
  });

  it("runs the move when the installer names the default folder", async () => {
    await seedOldFolder(["alpha"]);
    vi.stubEnv("ANTIDETECT_DATA_DIR", join(home, DATA_FOLDER_NAME));

    expect(await resolveAsMainDoes()).toBe(join(home, DATA_FOLDER_NAME));
    expect(await readdir(home)).toEqual([DATA_FOLDER_NAME]);
  });

  it("uses another named folder as it is and leaves the old folder in place", async () => {
    await seedOldFolder(["alpha"]);
    const custom = join(home, "custom-data");
    vi.stubEnv("ANTIDETECT_DATA_DIR", custom);

    expect(await resolveAsMainDoes()).toBe(custom);
    expect(await readdir(home)).toEqual([OLD_DATA_FOLDER_NAME]);
    expect(lines).toEqual([]);
  });
});
