// CRX3 reader (profile-extensions spec 2.3, 2.7, 2.8). It follows VerifyCrx3 of
// components/crx_file/crx_verifier.cc: every proof must verify over
// "CRX3 SignedData\0" + LE32(signed header size) + signed header + archive, and one proof key
// must hash to the declared crx_id. The header layout is components/crx_file/crx3.proto.

import { createHash, createPublicKey, verify } from "node:crypto";
import { extensionIdFromHex, extensionIdFromPublicKey } from "./extensionId.ts";
import { ExtensionRefusalError, refusals } from "./extensionRefusal.ts";

// kPublisherKeyHash of components/crx_file/crx_verifier.cc (Chromium 141.0.7390.54).
export const CHROME_WEB_STORE_PUBLISHER_KEY_HASH = Buffer.from(
  "61f7f2a6bfcf74cd0bc1fe2497cc9b04254c658f79f2145392867ea8366367cf",
  "hex",
);

export interface Crx3Package {
  id: string;
  publicKey: Buffer;
  archive: Buffer;
}

export interface Crx3Options {
  requirePublisherProof: boolean;
  publisherKeyHash?: Buffer;
}

interface KeyProof {
  publicKey: Buffer;
  signature: Buffer;
  algorithm: "rsa" | "ecdsa";
}

const MAGIC = Buffer.from("Cr24", "latin1");
const SIGNATURE_CONTEXT = Buffer.from("CRX3 SignedData\0", "latin1");
const ZIP_EOCD = Buffer.from([0x50, 0x4b, 0x05, 0x06]);
const ZIP_EOCD64 = Buffer.from([0x50, 0x4b, 0x06, 0x06]);

class ProtoFormatError extends Error {}

// Reads the length-delimited fields of one protobuf message, keyed by field number. Other wire
// types are skipped, as the generated lite parser does with unknown fields.
function readLengthDelimitedFields(bytes: Buffer): Map<number, Buffer[]> {
  const fields = new Map<number, Buffer[]>();
  let offset = 0;
  const readVarint = (): number => {
    let value = 0;
    let scale = 1;
    for (let i = 0; i < 10; i += 1) {
      const byte = bytes[offset];
      if (byte === undefined) throw new ProtoFormatError("truncated varint");
      offset += 1;
      value += (byte & 0x7f) * scale;
      if ((byte & 0x80) === 0) return value;
      scale *= 128;
    }
    throw new ProtoFormatError("varint too long");
  };
  while (offset < bytes.length) {
    const tag = readVarint();
    const field = Math.floor(tag / 8);
    const wireType = tag % 8;
    if (wireType === 0) readVarint();
    else if (wireType === 1) offset += 8;
    else if (wireType === 5) offset += 4;
    else if (wireType === 2) {
      const length = readVarint();
      if (offset + length > bytes.length) throw new ProtoFormatError("field past the end");
      const list = fields.get(field) ?? [];
      list.push(bytes.subarray(offset, offset + length));
      fields.set(field, list);
      offset += length;
    } else throw new ProtoFormatError(`wire type ${wireType}`);
    if (offset > bytes.length) throw new ProtoFormatError("field past the end");
  }
  return fields;
}

function readProofs(header: Map<number, Buffer[]>, field: number, algorithm: KeyProof["algorithm"]): KeyProof[] {
  return (header.get(field) ?? []).map((proofBytes) => {
    const proof = readLengthDelimitedFields(proofBytes);
    return {
      publicKey: proof.get(1)?.at(-1) ?? Buffer.alloc(0),
      signature: proof.get(2)?.at(-1) ?? Buffer.alloc(0),
      algorithm,
    };
  });
}

// A key or a signature that OpenSSL cannot parse counts as a failed proof. OpenSSL errors carry
// a `code` such as ERR_OSSL_ASN1_WRONG_TAG; any other error goes up.
function proofVerifies(proof: KeyProof, signedData: Buffer[]): boolean {
  try {
    const key = createPublicKey({ key: proof.publicKey, format: "der", type: "spki" });
    if (key.asymmetricKeyType !== (proof.algorithm === "rsa" ? "rsa" : "ec")) return false;
    return verify("sha256", Buffer.concat(signedData), key, proof.signature);
  } catch (error) {
    if (error instanceof Error && "code" in error) return false;
    throw error;
  }
}

function parseHeader(bytes: Buffer): { proofs: KeyProof[]; signedHeader: Buffer; declaredId: string; archive: Buffer } {
  if (bytes.length < 12 || !bytes.subarray(0, 4).equals(MAGIC) || bytes.readUInt32LE(4) !== 3) {
    throw new ExtensionRefusalError(refusals.notSignedCrx3());
  }
  const headerSize = bytes.readUInt32LE(8);
  if (12 + headerSize > bytes.length) throw new ExtensionRefusalError(refusals.notSignedCrx3());
  const headerBytes = bytes.subarray(12, 12 + headerSize);
  if (headerBytes.includes(ZIP_EOCD) || headerBytes.includes(ZIP_EOCD64)) {
    throw new ExtensionRefusalError(refusals.notSignedCrx3());
  }
  try {
    const header = readLengthDelimitedFields(headerBytes);
    const signedHeader = header.get(10000)?.at(-1) ?? Buffer.alloc(0);
    const crxId = readLengthDelimitedFields(signedHeader).get(1)?.at(-1);
    if (crxId?.length !== 16) throw new ExtensionRefusalError(refusals.notSignedCrx3());
    return {
      proofs: [...readProofs(header, 2, "rsa"), ...readProofs(header, 3, "ecdsa")],
      signedHeader,
      declaredId: extensionIdFromHex(crxId.toString("hex")),
      archive: bytes.subarray(12 + headerSize),
    };
  } catch (error) {
    if (error instanceof ProtoFormatError) throw new ExtensionRefusalError(refusals.notSignedCrx3());
    throw error;
  }
}

export function readCrx3(bytes: Buffer, options: Crx3Options): Crx3Package {
  const { proofs, signedHeader, declaredId, archive } = parseHeader(bytes);
  const publisherHash = options.publisherKeyHash ?? CHROME_WEB_STORE_PUBLISHER_KEY_HASH;
  const developer = proofs.find((proof) => extensionIdFromPublicKey(proof.publicKey) === declaredId);
  if (!developer) throw new ExtensionRefusalError(refusals.notSignedCrx3());
  const hasPublisher = proofs.some((proof) =>
    createHash("sha256").update(proof.publicKey).digest().equals(publisherHash),
  );
  if (options.requirePublisherProof && !hasPublisher) {
    throw new ExtensionRefusalError(refusals.notStoreSigned());
  }
  const sizeOctets = Buffer.alloc(4);
  sizeOctets.writeUInt32LE(signedHeader.length);
  const signedData = [SIGNATURE_CONTEXT, sizeOctets, signedHeader, archive];
  if (!proofs.every((proof) => proofVerifies(proof, signedData))) {
    throw new ExtensionRefusalError(refusals.notSignedCrx3());
  }
  return { id: declaredId, publicKey: Buffer.from(developer.publicKey), archive: Buffer.from(archive) };
}
