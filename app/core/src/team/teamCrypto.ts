// The end-to-end encryption of team-sharing spec 2.6 (D6, D7), all from
// node:crypto. Keys travel as base64 of the raw 32 bytes. A ciphertext is
// base64 of iv (12) | tag (16) | data. A wrap adds the ephemeral X25519 public
// key (32) in front. The AAD binds each ciphertext to its place, so a wrap
// moved to another machine or a record moved to another profile fails.

import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createPrivateKey,
  createPublicKey,
  diffieHellman,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  scrypt,
  type KeyObject,
} from "node:crypto";
import type { KeyWrap, RecoveryKdf } from "@antidetect/contracts";

const IV_BYTES = 12;
const TAG_BYTES = 16;
const RAW_KEY_BYTES = 32;
// scrypt cost of the recovery code (spec 2.2 uses the same for passwords).
const RECOVERY_KDF = { n: 2 ** 15, r: 8, p: 1 };
const SCRYPT_MAXMEM = 64 * 1024 * 1024;
const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
export const RECOVERY_CODE_LENGTH = 26;

export class TeamDecryptError extends Error {
  constructor(what: string, cause?: unknown) {
    super(`cannot decrypt ${what}: wrong key or changed data`, { cause });
    this.name = "TeamDecryptError";
  }
}

export interface MachineKeyPair {
  publicKey: string;
  privateKey: string;
}

export interface SealedRecoveryKey {
  sealedPrivateKey: string;
  kdf: RecoveryKdf;
}

export function generateMachineKeyPair(): MachineKeyPair {
  const { publicKey, privateKey } = generateKeyPairSync("x25519");
  const jwk = privateKey.export({ format: "jwk" });
  return {
    publicKey: fromBase64Url(publicKey.export({ format: "jwk" }).x!),
    privateKey: fromBase64Url(jwk.d!),
  };
}

export function publicKeyOf(privateKey: string): string {
  return fromBase64Url(createPublicKey(privateKeyObject(privateKey)).export({ format: "jwk" }).x!);
}

export function generateGroupKey(): Buffer {
  return randomBytes(RAW_KEY_BYTES);
}

export function wrapGroupKey(
  machinePublicKey: string,
  groupId: string,
  version: number,
  machineId: string | null,
  key: Buffer,
): string {
  const ephemeral = generateKeyPairSync("x25519");
  const ephemeralRaw = Buffer.from(fromBase64Url(ephemeral.publicKey.export({ format: "jwk" }).x!), "base64");
  const shared = diffieHellman({ privateKey: ephemeral.privateKey, publicKey: publicKeyObject(machinePublicKey) });
  const wrapKey = wrapKeyFrom(shared, ephemeralRaw, Buffer.from(machinePublicKey, "base64"));
  const sealed = seal(wrapKey, key, wrapAad(groupId, version, machineId));
  return Buffer.concat([ephemeralRaw, sealed]).toString("base64");
}

// machineId is the id of the machine that unwraps, null for the recovery key.
export function unwrapGroupKey(privateKey: string, wrap: KeyWrap, machineId: string | null): Buffer {
  const bytes = Buffer.from(wrap.wrapped, "base64");
  if (bytes.length < RAW_KEY_BYTES + IV_BYTES + TAG_BYTES) throw new TeamDecryptError(`the key wrap of group ${wrap.groupId}`);
  const ephemeralRaw = bytes.subarray(0, RAW_KEY_BYTES);
  const own = privateKeyObject(privateKey);
  const shared = diffieHellman({ privateKey: own, publicKey: publicKeyObject(ephemeralRaw.toString("base64")) });
  const ownPublic = Buffer.from(publicKeyOf(privateKey), "base64");
  const wrapKey = wrapKeyFrom(shared, ephemeralRaw, ownPublic);
  return open(wrapKey, bytes.subarray(RAW_KEY_BYTES), wrapAad(wrap.groupId, wrap.version, machineId), `the key wrap of group ${wrap.groupId} v${wrap.version}`);
}

export function encryptRecord(key: Buffer, profileId: string, recordVersion: number, value: unknown): string {
  return seal(key, Buffer.from(JSON.stringify(value), "utf8"), recordAad(profileId, recordVersion)).toString("base64");
}

export function decryptRecord<T>(key: Buffer, profileId: string, recordVersion: number, recordCt: string): T {
  const plain = open(key, Buffer.from(recordCt, "base64"), recordAad(profileId, recordVersion), `the record of profile ${profileId}`);
  return JSON.parse(plain.toString("utf8")) as T;
}

export function encryptName(key: Buffer, groupId: string, text: string): string {
  return seal(key, Buffer.from(text, "utf8"), nameAad(groupId)).toString("base64");
}

export function decryptName(key: Buffer, groupId: string, nameCt: string): string {
  return open(key, Buffer.from(nameCt, "base64"), nameAad(groupId), `a name in group ${groupId}`).toString("utf8");
}

// Six groups of four hex digits of the sha256 of the raw public key (spec 2.6
// flow 2). The approver and the new machine show the same text.
export function keyFingerprint(publicKey: string): string {
  const hex = createHash("sha256").update(Buffer.from(publicKey, "base64")).digest("hex").toUpperCase();
  return Array.from({ length: 6 }, (_, index) => hex.slice(index * 4, index * 4 + 4)).join(" ");
}

export function generateRecoveryCode(): string {
  const bytes = randomBytes(RECOVERY_CODE_LENGTH);
  return Array.from(bytes, (byte) => CROCKFORD[byte & 31]).join("");
}

// Crockford decoding rules: case, spaces and dashes do not count; I and L read
// as 1, O reads as 0.
export function normalizeRecoveryCode(code: string): string {
  return code
    .toUpperCase()
    .replace(/[\s-]/g, "")
    .replace(/[IL]/g, "1")
    .replace(/O/g, "0");
}

export async function sealRecoveryKey(code: string, privateKey: string): Promise<SealedRecoveryKey> {
  const salt = randomBytes(16);
  const kdf: RecoveryKdf = { salt: salt.toString("base64"), ...RECOVERY_KDF };
  const key = await recoveryKdf(code, kdf);
  return { sealedPrivateKey: seal(key, Buffer.from(privateKey, "base64"), Buffer.from("recovery")).toString("base64"), kdf };
}

export async function openRecoveryKey(code: string, sealed: SealedRecoveryKey): Promise<string> {
  const key = await recoveryKdf(code, sealed.kdf);
  return open(key, Buffer.from(sealed.sealedPrivateKey, "base64"), Buffer.from("recovery"), "the recovery key").toString("base64");
}

// The backup key of one archive (spec 2.8): the profile-backup-transfer pack
// takes it, so an archive opens only as its own profile and revision.
export function archiveKey(groupKey: Buffer, profileId: string, rev: number): Buffer {
  return Buffer.from(hkdfSync("sha256", groupKey, Buffer.alloc(0), `antidetect-archive|${profileId}|${rev}`, RAW_KEY_BYTES));
}

function recoveryKdf(code: string, kdf: RecoveryKdf): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(
      normalizeRecoveryCode(code),
      Buffer.from(kdf.salt, "base64"),
      RAW_KEY_BYTES,
      { N: kdf.n, r: kdf.r, p: kdf.p, maxmem: SCRYPT_MAXMEM },
      (error, derived) => (error ? reject(error) : resolve(derived)),
    );
  });
}

function wrapKeyFrom(shared: Buffer, ephemeralRaw: Buffer, recipientRaw: Buffer): Buffer {
  return Buffer.from(hkdfSync("sha256", shared, Buffer.concat([ephemeralRaw, recipientRaw]), "antidetect-key-wrap", RAW_KEY_BYTES));
}

function wrapAad(groupId: string, version: number, machineId: string | null): Buffer {
  return Buffer.from(`wrap|${groupId}|${version}|${machineId ?? "recovery"}`);
}

function recordAad(profileId: string, recordVersion: number): Buffer {
  return Buffer.from(`record|${profileId}|${recordVersion}`);
}

function nameAad(groupId: string): Buffer {
  return Buffer.from(`name|${groupId}`);
}

function seal(key: Buffer, plain: Buffer, aad: Buffer): Buffer {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(aad);
  const data = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]);
}

function open(key: Buffer, sealed: Buffer, aad: Buffer, what: string): Buffer {
  if (sealed.length < IV_BYTES + TAG_BYTES) throw new TeamDecryptError(what);
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, sealed.subarray(0, IV_BYTES));
    decipher.setAAD(aad);
    decipher.setAuthTag(sealed.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
    return Buffer.concat([decipher.update(sealed.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]);
  } catch (error) {
    throw new TeamDecryptError(what, error);
  }
}

// PKCS#8 DER of an X25519 private key: a fixed 16-byte prefix (RFC 8410), then
// the 32 raw bytes.
const X25519_PKCS8_PREFIX = Buffer.from("302e020100300506032b656e04220420", "hex");

function privateKeyObject(privateKey: string): KeyObject {
  const raw = Buffer.from(privateKey, "base64");
  if (raw.length !== RAW_KEY_BYTES) throw new TypeError(`an X25519 private key is 32 bytes, got ${raw.length}`);
  return createPrivateKey({ key: Buffer.concat([X25519_PKCS8_PREFIX, raw]), format: "der", type: "pkcs8" });
}

function publicKeyObject(publicKey: string): KeyObject {
  const raw = Buffer.from(publicKey, "base64");
  if (raw.length !== RAW_KEY_BYTES) throw new TypeError(`an X25519 public key is 32 bytes, got ${raw.length}`);
  return createPublicKey({ key: { kty: "OKP", crv: "X25519", x: raw.toString("base64url") }, format: "jwk" });
}

function fromBase64Url(value: string): string {
  return Buffer.from(value, "base64url").toString("base64");
}
