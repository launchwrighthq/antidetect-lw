// Writes the manifest `key` that keeps one Chrome id for every version folder of an entry
// (profile-extensions spec 2.3, D2). A folder without a key gets an RSA-2048 public key; the
// private key is never written, because the app never signs a package.

import { createPublicKey, generateKeyPair } from "node:crypto";
import { rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { extensionIdFromPublicKey } from "./extensionId.ts";
import { readManifestObject } from "./extensionManifest.ts";
import { ExtensionInputError } from "./extensionRefusal.ts";

const generateKeyPairAsync = promisify(generateKeyPair);

async function generatePublicKey(): Promise<Buffer> {
  const { publicKey } = await generateKeyPairAsync("rsa", { modulusLength: 2048 });
  return publicKey.export({ format: "der", type: "spki" });
}

function decodeManifestKey(key: string): Buffer {
  const der = Buffer.from(key.replace(/\s+/g, ""), "base64");
  try {
    createPublicKey({ key: der, format: "der", type: "spki" });
  } catch (error) {
    throw new ExtensionInputError(`The manifest key is not a public key (${(error as Error).message}).`);
  }
  return der;
}

export async function writeManifestKey(dir: string, publicKey: Buffer | null): Promise<string> {
  const path = join(dir, "manifest.json");
  const manifest = await readManifestObject(dir);
  if (publicKey === null && typeof manifest.key === "string" && manifest.key !== "") {
    return extensionIdFromPublicKey(decodeManifestKey(manifest.key));
  }
  const der = publicKey ?? (await generatePublicKey());
  manifest.key = der.toString("base64");
  await writeFile(`${path}.tmp`, `${JSON.stringify(manifest, null, 2)}\n`);
  await rename(`${path}.tmp`, path);
  return extensionIdFromPublicKey(der);
}
