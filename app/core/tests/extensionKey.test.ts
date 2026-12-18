// Stable extension ids from the manifest key (profile-extensions spec 2.3, 3.3 "Id stability", D2).

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { extensionIdFromPublicKey } from "../src/extensionId.ts";
import { writeManifestKey } from "../src/extensionKey.ts";
import { ExtensionInputError } from "../src/extensionRefusal.ts";
import { rsaKey } from "./support/crxFixture.ts";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "antidetect-key-test-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function writeManifest(folder: string, manifest: Record<string, unknown>): Promise<void> {
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, "manifest.json"), JSON.stringify(manifest));
}

async function manifestKey(folder: string): Promise<unknown> {
  return (JSON.parse(await readFile(join(folder, "manifest.json"), "utf8")) as { key?: unknown }).key;
}

describe("writeManifestKey", () => {
  it("writes a CRX3 key as base64 DER and returns its id", async () => {
    const key = rsaKey();
    await writeManifest(dir, { manifest_version: 3, name: "A", version: "1", key: "c3RhbGU=" });
    const id = await writeManifestKey(dir, key.publicKeyDer);
    expect(id).toBe(extensionIdFromPublicKey(key.publicKeyDer));
    expect(await manifestKey(dir)).toBe(key.publicKeyDer.toString("base64"));
  });

  it("generates a key once for a folder without one and drops the private key", async () => {
    await writeManifest(dir, { manifest_version: 3, name: "A", version: "1" });
    const id = await writeManifestKey(dir, null);
    const key = await manifestKey(dir);
    expect(typeof key).toBe("string");
    expect(id).toBe(extensionIdFromPublicKey(Buffer.from(key as string, "base64")));
    expect(await writeManifestKey(dir, null)).toBe(id);
    expect(await manifestKey(dir)).toBe(key);
    expect(await readdir(dir)).toEqual(["manifest.json"]);
    expect(await readFile(join(dir, "manifest.json"), "utf8")).not.toContain("PRIVATE");
  });

  it("gives two version folders of one entry the same id", async () => {
    const v1 = join(dir, "v1");
    const v2 = join(dir, "v2");
    await writeManifest(v1, { manifest_version: 3, name: "A", version: "1.0" });
    const id = await writeManifestKey(v1, null);
    await cp(v1, v2, { recursive: true });
    const manifest = JSON.parse(await readFile(join(v2, "manifest.json"), "utf8")) as Record<string, unknown>;
    await writeManifest(v2, { ...manifest, version: "2.0" });
    expect(await writeManifestKey(v2, null)).toBe(id);
  });

  it("keeps an existing manifest key", async () => {
    const key = rsaKey();
    await writeManifest(dir, { manifest_version: 3, name: "A", version: "1", key: key.publicKeyDer.toString("base64") });
    expect(await writeManifestKey(dir, null)).toBe(extensionIdFromPublicKey(key.publicKeyDer));
  });

  it("refuses a manifest key that is no public key", async () => {
    await writeManifest(dir, { manifest_version: 3, name: "A", version: "1", key: "bm90IGEga2V5" }); // fake key: gitleaks:allow
    await expect(writeManifestKey(dir, null)).rejects.toBeInstanceOf(ExtensionInputError);
  });
});
