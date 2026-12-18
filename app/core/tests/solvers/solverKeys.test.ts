// D8, 2.9, 3.3 Key privacy: a key lives in the secret file under
// solver-key/<provider>, the list reports only whether it is set, and a bad
// provider or an empty value is refused.

import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openFileKeychain, type KeychainStore } from "@antidetect/proxy";
import { SolverKeys } from "../../src/solvers/solverKeys.ts";

const FAKE_KEY = "CAP-test-0000000000000000000000000000";

describe("SolverKeys", () => {
  let dir: string;
  let keychain: KeychainStore;
  let keys: SolverKeys;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "solver-keys-"));
    keychain = await openFileKeychain(join(dir, "secrets.json"));
    keys = new SolverKeys(keychain);
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("stores a key under solver-key/<provider> and lists only whether each one is set", async () => {
    await keys.set("capsolver", ` ${FAKE_KEY} `);
    const file = JSON.parse(await readFile(join(dir, "secrets.json"), "utf8")) as Record<string, unknown>;
    expect(JSON.stringify(file)).toContain("solver-key/capsolver");
    expect(await keychain.get("solver-key/capsolver")).toBe(FAKE_KEY);
    const listed = await keys.list();
    expect(listed).toEqual([
      { id: "capsolver", set: true },
      { id: "capzy", set: false },
      { id: "2captcha", set: false },
      { id: "anticaptcha", set: false },
      { id: "claude-vision", set: false },
      { id: "openai-vision", set: false },
    ]);
    expect(JSON.stringify(listed)).not.toContain(FAKE_KEY);
    expect(await keys.get("capsolver")).toBe(FAKE_KEY);
  });

  it("removes a key", async () => {
    await keys.set("capzy", FAKE_KEY);
    await keys.remove("capzy");
    expect(await keys.get("capzy")).toBeNull();
  });

  it("refuses an empty value and an unknown provider", async () => {
    await expect(keys.set("capzy", "   ")).rejects.toMatchObject({ statusCode: 422, code: "invalid_solver_key" });
    await expect(keys.set("capzy", 42)).rejects.toMatchObject({ statusCode: 422 });
    await expect(keys.set("builtin" as never, FAKE_KEY)).rejects.toMatchObject({ statusCode: 404 });
  });
});
