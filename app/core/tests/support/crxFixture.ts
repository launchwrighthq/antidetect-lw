// Builds CRX3 packages for tests with generated keys, in the layout of
// components/crx_file/crx3.proto. A test publisher key stands in for the Web Store key: pass
// publisherKeyHash(publisher) to readCrx3 or to the stager.

import { createHash, generateKeyPairSync, sign, type KeyObject } from "node:crypto";

export interface CrxKey {
  kind: "rsa" | "ecdsa";
  privateKey: KeyObject;
  publicKeyDer: Buffer;
}

export function rsaKey(): CrxKey {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  return { kind: "rsa", privateKey, publicKeyDer: publicKey.export({ format: "der", type: "spki" }) };
}

export function ecdsaKey(): CrxKey {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  return { kind: "ecdsa", privateKey, publicKeyDer: publicKey.export({ format: "der", type: "spki" }) };
}

export function publisherKeyHash(key: CrxKey): Buffer {
  return createHash("sha256").update(key.publicKeyDer).digest();
}

function varint(value: number): Buffer {
  const bytes: number[] = [];
  let rest = value;
  while (rest >= 0x80) {
    bytes.push((rest % 0x80) | 0x80);
    rest = Math.floor(rest / 0x80);
  }
  bytes.push(rest);
  return Buffer.from(bytes);
}

function field(number: number, value: Buffer): Buffer {
  return Buffer.concat([varint(number * 8 + 2), varint(value.length), value]);
}

export interface Crx3FixtureOptions {
  developer: CrxKey;
  publisher?: CrxKey;
  // Signs with these keys too, such as a second developer key.
  extraSigners?: CrxKey[];
  // Declares the crx_id of another key, so no proof matches the declared id.
  declareIdOf?: CrxKey;
}

export function buildCrx3(archive: Buffer, options: Crx3FixtureOptions): Buffer {
  const idKey = options.declareIdOf ?? options.developer;
  const crxId = createHash("sha256").update(idKey.publicKeyDer).digest().subarray(0, 16);
  const signedHeader = field(1, crxId);
  const size = Buffer.alloc(4);
  size.writeUInt32LE(signedHeader.length);
  const signedData = Buffer.concat([Buffer.from("CRX3 SignedData\0", "latin1"), size, signedHeader, archive]);
  const signers = [options.developer, ...(options.publisher ? [options.publisher] : []), ...(options.extraSigners ?? [])];
  const proofs = signers.map((key) =>
    field(key.kind === "rsa" ? 2 : 3, Buffer.concat([field(1, key.publicKeyDer), field(2, sign("sha256", signedData, key.privateKey))])),
  );
  const header = Buffer.concat([...proofs, field(10000, signedHeader)]);
  const prefix = Buffer.alloc(12);
  prefix.write("Cr24", 0, "latin1");
  prefix.writeUInt32LE(3, 4);
  prefix.writeUInt32LE(header.length, 8);
  return Buffer.concat([prefix, header, archive]);
}

// A CRX2 file: magic, version 2, key and signature lengths, key, SHA-1 RSA signature, archive.
export function buildCrx2(archive: Buffer, key: CrxKey): Buffer {
  const signature = sign("sha1", archive, key.privateKey);
  const prefix = Buffer.alloc(16);
  prefix.write("Cr24", 0, "latin1");
  prefix.writeUInt32LE(2, 4);
  prefix.writeUInt32LE(key.publicKeyDer.length, 8);
  prefix.writeUInt32LE(signature.length, 12);
  return Buffer.concat([prefix, key.publicKeyDer, signature, archive]);
}
