// CRX3 reader (profile-extensions spec 3.3 "CRX3 reader" and "Publisher proof", D2, R7).

import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { CHROME_WEB_STORE_PUBLISHER_KEY_HASH, readCrx3 } from "../src/crx3.ts";
import { extensionIdFromPublicKey } from "../src/extensionId.ts";
import { ExtensionRefusalError } from "../src/extensionRefusal.ts";
import { buildCrx2, buildCrx3, ecdsaKey, publisherKeyHash, rsaKey } from "./support/crxFixture.ts";
import { buildExtensionZip, mv3Manifest } from "./support/zipFixture.ts";

const developer = rsaKey();
const publisher = ecdsaKey();
const archive = buildExtensionZip(mv3Manifest(), { "background.js": "console.log(1);" });

function refusalCode(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    if (error instanceof ExtensionRefusalError) return error.refusal.code;
    throw error;
  }
  throw new Error("expected a refusal");
}

function flipByte(bytes: Buffer, index: number): void {
  bytes.writeUInt8(bytes.readUInt8(index) ^ 0x01, index);
}

describe("extensionIdFromPublicKey", () => {
  it("maps the first 32 hex digits of the key SHA-256 to a to p", () => {
    const hex = createHash("sha256").update(developer.publicKeyDer).digest("hex").slice(0, 32);
    const id = extensionIdFromPublicKey(developer.publicKeyDer);
    expect(id).toMatch(/^[a-p]{32}$/);
    expect([...id].map((letter) => (letter.charCodeAt(0) - 97).toString(16)).join("")).toBe(hex);
  });
});

describe("readCrx3", () => {
  it("pins the Chrome Web Store key hash of crx_verifier.cc", () => {
    expect(CHROME_WEB_STORE_PUBLISHER_KEY_HASH.toString("hex")).toBe(
      "61f7f2a6bfcf74cd0bc1fe2497cc9b04254c658f79f2145392867ea8366367cf",
    );
  });

  it("returns the id from the developer key, the key and the archive", () => {
    const crx = readCrx3(buildCrx3(archive, { developer }), { requirePublisherProof: false });
    expect(crx.id).toBe(extensionIdFromPublicKey(developer.publicKeyDer));
    expect(crx.publicKey.equals(developer.publicKeyDer)).toBe(true);
    expect(crx.archive.equals(archive)).toBe(true);
  });

  it("accepts an ECDSA developer key", () => {
    const key = ecdsaKey();
    expect(readCrx3(buildCrx3(archive, { developer: key }), { requirePublisherProof: false }).id).toBe(
      extensionIdFromPublicKey(key.publicKeyDer),
    );
  });

  it("refuses a changed archive byte", () => {
    const bytes = buildCrx3(archive, { developer });
    flipByte(bytes, bytes.length - 30);
    expect(refusalCode(() => readCrx3(bytes, { requirePublisherProof: false }))).toBe("not_signed_crx3");
  });

  it("refuses a changed signature byte", () => {
    const bytes = buildCrx3(archive, { developer });
    const headerEnd = 12 + bytes.readUInt32LE(8);
    flipByte(bytes, headerEnd - 40);
    expect(refusalCode(() => readCrx3(bytes, { requirePublisherProof: false }))).toBe("not_signed_crx3");
  });

  it("refuses a CRX2 file", () => {
    expect(refusalCode(() => readCrx3(buildCrx2(archive, developer), { requirePublisherProof: false }))).toBe(
      "not_signed_crx3",
    );
  });

  it("refuses a package with no developer proof for the declared id", () => {
    const bytes = buildCrx3(archive, { developer, declareIdOf: rsaKey() });
    expect(refusalCode(() => readCrx3(bytes, { requirePublisherProof: false }))).toBe("not_signed_crx3");
  });

  it("refuses a package where a second proof fails", () => {
    const good = buildCrx3(archive, { developer, extraSigners: [ecdsaKey()] });
    // The header ends with field 10000: a 3-byte tag, a 1-byte length and 18 bytes of SignedData.
    // The bytes before it end the last proof's signature.
    const signedHeaderStart = 12 + good.readUInt32LE(8) - 22;
    expect([...good.subarray(signedHeaderStart, signedHeaderStart + 3)]).toEqual([0x82, 0xf1, 0x04]);
    flipByte(good, signedHeaderStart - 5);
    expect(refusalCode(() => readCrx3(good, { requirePublisherProof: false }))).toBe("not_signed_crx3");
  });

  it("refuses bytes that are no CRX at all", () => {
    expect(refusalCode(() => readCrx3(archive, { requirePublisherProof: false }))).toBe("not_signed_crx3");
  });

  it("refuses a store package without the publisher proof (R7)", () => {
    const bytes = buildCrx3(archive, { developer });
    expect(
      refusalCode(() => readCrx3(bytes, { requirePublisherProof: true, publisherKeyHash: publisherKeyHash(publisher) })),
    ).toBe("not_store_signed");
  });

  it("accepts a store package with the publisher proof", () => {
    const bytes = buildCrx3(archive, { developer, publisher });
    const crx = readCrx3(bytes, { requirePublisherProof: true, publisherKeyHash: publisherKeyHash(publisher) });
    expect(crx.id).toBe(extensionIdFromPublicKey(developer.publicKeyDer));
  });

  it("refuses a test publisher proof against the real Web Store key hash", () => {
    const bytes = buildCrx3(archive, { developer, publisher });
    expect(refusalCode(() => readCrx3(bytes, { requirePublisherProof: true }))).toBe("not_store_signed");
  });

  it("accepts a .crx source without the publisher proof", () => {
    const bytes = buildCrx3(archive, { developer });
    expect(readCrx3(bytes, { requirePublisherProof: false, publisherKeyHash: publisherKeyHash(publisher) }).id).toBe(
      extensionIdFromPublicKey(developer.publicKeyDer),
    );
  });
});
