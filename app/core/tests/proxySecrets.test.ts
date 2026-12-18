// Proxy passwords survive a daemon restart: the proxy store keeps the secret in
// the file keychain at <dataDir>/secrets.json, and a reopened store reads it
// back. A secrets file open to group or others stops the daemon start.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDatabase } from "@antidetect/profiles";
import { openFileKeychain } from "@antidetect/proxy";
import { buildCoreService, ProxyStore, resolveConfig } from "../src/index.ts";

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "antidetect-secrets-"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("proxy secrets across a restart", () => {
  it("reads the stored password back after the store and keychain reopen", async () => {
    const secretsPath = join(dir, "secrets.json");
    const firstDb = openDatabase(join(dir, "app.db"));
    const first = new ProxyStore(firstDb, await openFileKeychain(secretsPath));
    const id = await first.create({ type: "HTTP", host: "proxy.example", port: 8080, username: "u", password: "s3cret" });
    firstDb.close();

    const secondDb = openDatabase(join(dir, "app.db"));
    const second = new ProxyStore(secondDb, await openFileKeychain(secretsPath));
    expect(await second.toProxyConfig(id)).toEqual({
      type: "HTTP",
      host: "proxy.example",
      port: 8080,
      username: "u",
      password: "s3cret",
    });
    secondDb.close();
  });

  it.skipIf(process.platform === "win32")("refuses to start when secrets.json is open to group or others", async () => {
    const secretsPath = join(dir, "secrets.json");
    await writeFile(secretsPath, "{}\n", { mode: 0o600 });
    await chmod(secretsPath, 0o640);
    await expect(buildCoreService(resolveConfig({ dataDir: dir }))).rejects.toThrow(/chmod 600/);
  });
});
