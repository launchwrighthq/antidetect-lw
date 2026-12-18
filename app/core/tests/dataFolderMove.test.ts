// The one-time data folder move (public open-source spec 2.3, R3), under a temp HOME.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { chmod, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DATA_FOLDER_NAME, moveOldDataFolder, OLD_DATA_FOLDER_NAME } from "../src/dataFolderMove.ts";

let home: string;
let oldDir: string;
let newDir: string;
let lines: string[];
const log = (line: string): void => {
  lines.push(line);
};

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "antidetect-home-test-"));
  oldDir = join(home, OLD_DATA_FOLDER_NAME);
  newDir = join(home, DATA_FOLDER_NAME);
  lines = [];
});
afterEach(async () => {
  await chmod(home, 0o700);
  await rm(home, { recursive: true, force: true });
});

async function writeProfile(dataDir: string, id: string): Promise<void> {
  await mkdir(join(dataDir, "profiles", id), { recursive: true });
  await writeFile(join(dataDir, "profiles", id, "Preferences"), `{"id":"${id}"}`);
  await writeFile(join(dataDir, "app.db"), "app");
}

async function present(path: string): Promise<boolean> {
  return stat(path).then(
    () => true,
    () => false,
  );
}

describe("moveOldDataFolder", () => {
  it("moves the old folder with every profile when only the old folder exists", async () => {
    await writeProfile(oldDir, "p1");
    await writeProfile(oldDir, "p2");

    expect(await moveOldDataFolder(home, log)).toBe(newDir);

    expect(await present(oldDir)).toBe(false);
    expect(await readFile(join(newDir, "profiles", "p1", "Preferences"), "utf8")).toBe('{"id":"p1"}');
    expect(await readFile(join(newDir, "profiles", "p2", "Preferences"), "utf8")).toBe('{"id":"p2"}');
    expect(await readFile(join(newDir, "app.db"), "utf8")).toBe("app");
    expect(lines).toEqual([`data folder: moved ${oldDir} to ${newDir}`]);
  });

  it("refuses to move when both folders hold data, uses the new one and logs it", async () => {
    await writeProfile(oldDir, "old");
    await writeProfile(newDir, "new");

    expect(await moveOldDataFolder(home, log)).toBe(newDir);

    expect(await present(join(oldDir, "profiles", "old", "Preferences"))).toBe(true);
    expect(await present(join(newDir, "profiles", "old"))).toBe(false);
    expect(lines).toEqual([`data folder: both ${oldDir} and ${newDir} exist; uses ${newDir} and leaves ${oldDir} in place`]);
  });

  it("moves the old folder over an empty new folder that an installer made", async () => {
    await writeProfile(oldDir, "p1");
    await mkdir(newDir);

    expect(await moveOldDataFolder(home, log)).toBe(newDir);

    expect(await present(oldDir)).toBe(false);
    expect(await present(join(newDir, "profiles", "p1", "Preferences"))).toBe(true);
  });

  it("uses the new folder and logs nothing when there is no old folder", async () => {
    expect(await moveOldDataFolder(home, log)).toBe(newDir);
    await writeProfile(newDir, "p1");
    expect(await moveOldDataFolder(home, log)).toBe(newDir);
    expect(lines).toEqual([]);
  });

  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "keeps and uses the old folder when the move fails",
    async () => {
      await writeProfile(oldDir, "p1");
      await chmod(home, 0o500);

      expect(await moveOldDataFolder(home, log)).toBe(oldDir);

      expect(await readFile(join(oldDir, "profiles", "p1", "Preferences"), "utf8")).toBe('{"id":"p1"}');
      expect(await present(newDir)).toBe(false);
      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatch(/^data folder: cannot move .+ \(.*EACCES.*\); uses /);
    },
  );
});
