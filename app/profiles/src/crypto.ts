// The archive key (spec section 2.4). A passphrase stretches with scrypt at the
// cost the header names. A backup key is 32 random bytes used as they are. Only
// one scrypt derivation runs at a time per core, so its 128 MiB never stacks.

import { createHash, createHmac, hkdfSync, scrypt, timingSafeEqual } from "node:crypto";
import { ArchiveError, damaged } from "./archive/archiveErrors.ts";
import { KEY_CHECK_LENGTH, KEY_ID_LENGTH, type ArchiveKey, type HeaderFields, type HeaderParams } from "./archive/header.ts";

export const MIN_PASSPHRASE_LENGTH = 12;
export const BACKUP_KEY_LENGTH = 32;
const KEY_LENGTH = 32;
// scrypt needs 128 * N * r bytes plus a little: 128 MiB at N 2^17, r 8.
const SCRYPT_MAXMEM = 192 * 1024 * 1024;
const MAX_LOG2_N = 20;
const MAX_R = 16;
const MAX_P = 4;
const KEY_CHECK_INFO = "ADVPPROF key check key";
const KEY_CHECK_LABEL = "ADVPPROF key check";

let scryptQueue: Promise<unknown> = Promise.resolve();

export function backupKeyId(key: Buffer): Buffer {
  return createHash("sha256").update(key).digest().subarray(0, KEY_ID_LENGTH);
}

// The key check of amendment A4: HMAC-SHA256 of a fixed label under an HKDF
// child of the archive key, so the check never exposes the cipher key itself.
export function keyCheckOf(cipherKey: Buffer, salt: Buffer): Buffer {
  const checkKey = Buffer.from(hkdfSync("sha256", cipherKey, salt, KEY_CHECK_INFO, 32));
  return createHmac("sha256", checkKey).update(KEY_CHECK_LABEL).digest().subarray(0, KEY_CHECK_LENGTH);
}

// A key that fails the key check is a wrong key, before any chunk is read. A
// format 2 header has no key check, so its chunk 0 tag does that job.
export async function unlockArchiveKey(header: HeaderFields, key: ArchiveKey): Promise<Buffer> {
  const cipherKey = await deriveArchiveKey(header, key);
  if (header.keyCheck !== null && !timingSafeEqual(header.keyCheck, keyCheckOf(cipherKey, header.salt))) {
    throw new ArchiveError("wrong_passphrase", "the passphrase or key does not open this archive");
  }
  return cipherKey;
}

export async function deriveArchiveKey(header: HeaderParams, key: ArchiveKey): Promise<Buffer> {
  if (key.kind !== header.keyKind) {
    throw new ArchiveError("wrong_passphrase", `the archive needs a ${header.keyKind} key, not a ${key.kind} key`);
  }
  if (key.kind === "backup") return checkedBackupKey(header, key.key);
  const { log2N, r, p } = header.scrypt;
  if (log2N < 1 || log2N > MAX_LOG2_N || r < 1 || r > MAX_R || p < 1 || p > MAX_P) {
    throw damaged(`the archive header names scrypt cost 2^${log2N}, r ${r}, p ${p}, outside the allowed range`);
  }
  const run = scryptQueue.then(() => stretch(key.passphrase, header.salt, 2 ** log2N, r, p));
  scryptQueue = run.catch(() => undefined);
  return run;
}

function checkedBackupKey(header: HeaderParams, key: Buffer): Buffer {
  if (key.length !== BACKUP_KEY_LENGTH) {
    throw new ArchiveError("wrong_passphrase", `a backup key has ${BACKUP_KEY_LENGTH} bytes, not ${key.length}`);
  }
  if (header.keyId !== null && !header.keyId.equals(backupKeyId(key))) {
    throw new ArchiveError("wrong_passphrase", "the archive was made with another backup key");
  }
  return key;
}

function stretch(passphrase: string, salt: Buffer, N: number, r: number, p: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(passphrase.normalize("NFC"), salt, KEY_LENGTH, { N, r, p, maxmem: SCRYPT_MAXMEM }, (error, derived) => {
      if (error) reject(new Error(`scrypt key derivation failed: ${error.message}`, { cause: error }));
      else resolve(derived);
    });
  });
}
