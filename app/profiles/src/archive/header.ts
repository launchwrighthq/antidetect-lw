// The plain header of the archive (spec section 2.3 and amendment A4). Format 3
// is 61 bytes: magic, format version, key kind, scrypt log2 N, r and p, salt,
// key id, nonce prefix and key check. Format 2 is the same 45 bytes without the
// key check. The whole header is the associated data of every chunk.

import { randomBytes } from "node:crypto";
import { ArchiveError } from "./archiveErrors.ts";

export const ARCHIVE_FORMAT_VERSION = 3;
const READ_FORMATS = [2, 3];
export const MAGIC = Buffer.from("ADVPPROF", "ascii");
export const SALT_LENGTH = 16;
export const KEY_ID_LENGTH = 8;
export const NONCE_PREFIX_LENGTH = 7;
export const KEY_CHECK_LENGTH = 16;
export const HEADER_PREFIX_LENGTH = MAGIC.length + 2;
const FORMAT_2_LENGTH = HEADER_PREFIX_LENGTH + 1 + 3 + SALT_LENGTH + KEY_ID_LENGTH + NONCE_PREFIX_LENGTH;
export const HEADER_LENGTH = FORMAT_2_LENGTH + KEY_CHECK_LENGTH;

export const SCRYPT_LOG2_N = 17;
export const SCRYPT_R = 8;
export const SCRYPT_P = 1;

export type ArchiveKeyKind = "passphrase" | "backup";

export type ArchiveKey = { kind: "passphrase"; passphrase: string } | { kind: "backup"; key: Buffer };

export interface ArchiveHeader {
  formatVersion: number;
  keyKind: ArchiveKeyKind;
  keyId: Buffer | null;
}

// What the key derivation reads. The writer draws it before the key check exists.
export interface HeaderParams {
  keyKind: ArchiveKeyKind;
  keyId: Buffer | null;
  scrypt: { log2N: number; r: number; p: number };
  salt: Buffer;
  noncePrefix: Buffer;
}

export interface HeaderFields extends ArchiveHeader, HeaderParams {
  // Null in a format 2 archive, which has no key check.
  keyCheck: Buffer | null;
  // The header bytes as written, used as associated data.
  bytes: Buffer;
}

const KIND_BYTE: Record<ArchiveKeyKind, number> = { passphrase: 1, backup: 2 };

export function newHeaderParams(keyKind: ArchiveKeyKind, keyId: Buffer | null): HeaderParams {
  const scrypt =
    keyKind === "passphrase" ? { log2N: SCRYPT_LOG2_N, r: SCRYPT_R, p: SCRYPT_P } : { log2N: 0, r: 0, p: 0 };
  return { keyKind, keyId, scrypt, salt: randomBytes(SALT_LENGTH), noncePrefix: randomBytes(NONCE_PREFIX_LENGTH) };
}

export function newHeader(params: HeaderParams, keyCheck: Buffer): HeaderFields {
  if (keyCheck.length !== KEY_CHECK_LENGTH) throw new Error(`a key check has ${KEY_CHECK_LENGTH} bytes, not ${keyCheck.length}`);
  const bytes = Buffer.alloc(HEADER_LENGTH);
  let at = MAGIC.copy(bytes, 0);
  at = bytes.writeUInt16BE(ARCHIVE_FORMAT_VERSION, at);
  at = bytes.writeUInt8(KIND_BYTE[params.keyKind], at);
  at = bytes.writeUInt8(params.scrypt.log2N, at);
  at = bytes.writeUInt8(params.scrypt.r, at);
  at = bytes.writeUInt8(params.scrypt.p, at);
  at += params.salt.copy(bytes, at);
  if (params.keyId !== null) params.keyId.copy(bytes, at);
  at += KEY_ID_LENGTH;
  at += params.noncePrefix.copy(bytes, at);
  keyCheck.copy(bytes, at);
  return { ...params, formatVersion: ARCHIVE_FORMAT_VERSION, keyCheck, bytes };
}

// The whole header length that the magic and format version at the start name.
export function headerLength(prefix: Buffer): number {
  if (prefix.length < HEADER_PREFIX_LENGTH || !prefix.subarray(0, MAGIC.length).equals(MAGIC)) {
    throw new ArchiveError("not_a_profile_file", "the file is not an Antidetect LW profile archive");
  }
  const formatVersion = prefix.readUInt16BE(MAGIC.length);
  if (!READ_FORMATS.includes(formatVersion)) {
    throw new ArchiveError(
      "not_a_profile_file",
      `the archive has format version ${formatVersion}; this app reads formats ${READ_FORMATS.join(" and ")} only`,
    );
  }
  return formatVersion === 2 ? FORMAT_2_LENGTH : HEADER_LENGTH;
}

export function parseHeader(bytes: Buffer): HeaderFields {
  const length = headerLength(bytes);
  if (bytes.length < length) throw new ArchiveError("not_a_profile_file", "the file ends inside the archive header");
  const formatVersion = bytes.readUInt16BE(MAGIC.length);
  const kindByte = bytes.readUInt8(HEADER_PREFIX_LENGTH);
  const keyKind = kindByte === 1 ? "passphrase" : kindByte === 2 ? "backup" : null;
  if (keyKind === null) throw new ArchiveError("not_a_profile_file", `the archive has an unknown key kind ${kindByte}`);
  let at = HEADER_PREFIX_LENGTH + 1;
  const scrypt = { log2N: bytes.readUInt8(at), r: bytes.readUInt8(at + 1), p: bytes.readUInt8(at + 2) };
  at += 3;
  const salt = Buffer.from(bytes.subarray(at, at + SALT_LENGTH));
  at += SALT_LENGTH;
  const keyId = Buffer.from(bytes.subarray(at, at + KEY_ID_LENGTH));
  at += KEY_ID_LENGTH;
  const noncePrefix = Buffer.from(bytes.subarray(at, at + NONCE_PREFIX_LENGTH));
  at += NONCE_PREFIX_LENGTH;
  return {
    formatVersion,
    keyKind,
    keyId: keyKind === "backup" ? keyId : null,
    scrypt,
    salt,
    noncePrefix,
    keyCheck: length === HEADER_LENGTH ? Buffer.from(bytes.subarray(at, length)) : null,
    bytes: Buffer.from(bytes.subarray(0, length)),
  };
}

export function publicHeader(fields: HeaderFields): ArchiveHeader {
  return { formatVersion: fields.formatVersion, keyKind: fields.keyKind, keyId: fields.keyId };
}
