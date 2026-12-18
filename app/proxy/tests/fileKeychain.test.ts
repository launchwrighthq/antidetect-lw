import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { chmod, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openFileKeychain } from "../src/index.ts";

const posix = process.platform !== "win32";
let dir: string;
let path: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "antidetect-keychain-"));
  path = join(dir, "secrets.json");
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("file keychain", () => {
  it("creates the file with mode 0600", async () => {
    await openFileKeychain(path);
    expect(JSON.parse(await readFile(path, "utf8"))).toEqual({});
    if (posix) expect((await stat(path)).mode & 0o777).toBe(0o600);
  });

  it("keeps a secret across a reopen, as after a restart", async () => {
    const first = await openFileKeychain(path);
    await first.set("proxy/px1/password", "s3cret");
    const second = await openFileKeychain(path);
    expect(await second.get("proxy/px1/password")).toBe("s3cret");
    expect(await second.get("missing")).toBeNull();
  });

  it("removes a key and keeps the others", async () => {
    const keychain = await openFileKeychain(path);
    await keychain.set("a", "1");
    await keychain.set("b", "2");
    await keychain.remove("a");
    expect(await keychain.get("a")).toBeNull();
    expect(await keychain.get("b")).toBe("2");
  });

  it("loses no write when sets run at the same time, and leaves no temp file", async () => {
    const keychain = await openFileKeychain(path);
    await Promise.all(Array.from({ length: 20 }, (_, index) => keychain.set(`k${index}`, `v${index}`)));
    for (let index = 0; index < 20; index += 1) expect(await keychain.get(`k${index}`)).toBe(`v${index}`);
    expect(await readdir(dir)).toEqual(["secrets.json"]);
    if (posix) expect((await stat(path)).mode & 0o777).toBe(0o600);
  });

  it.skipIf(!posix)("refuses a file that group or others can read", async () => {
    await writeFile(path, "{}\n", { mode: 0o600 });
    await chmod(path, 0o644);
    await expect(openFileKeychain(path)).rejects.toThrow(/mode 0644, open to group or others; run: chmod 600/);
  });

  it("refuses a file that is not one JSON object", async () => {
    await writeFile(path, "[]", { mode: 0o600 });
    await expect(openFileKeychain(path)).rejects.toThrow(/must hold one JSON object/);
  });
});
