// The recovery key of spec section 2.4: the 32-byte backup key in Crockford
// base32, 52 characters in groups of four joined by hyphens. Decoding ignores
// case, spaces and hyphens, and reads I and L as 1 and O as 0.

import { BACKUP_KEY_LENGTH } from "../crypto.ts";
import { ArchiveError } from "./archiveErrors.ts";

const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const ALIASES: Record<string, string> = { I: "1", L: "1", O: "0" };
const KEY_CHARS = Math.ceil((BACKUP_KEY_LENGTH * 8) / 5);

export function encodeRecoveryKey(key: Buffer): string {
  let bits = 0;
  let value = 0;
  let text = "";
  for (const byte of key) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      text += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
    value &= (1 << bits) - 1;
  }
  if (bits > 0) text += ALPHABET[(value << (5 - bits)) & 31];
  return text.match(/.{1,4}/g)?.join("-") ?? "";
}

export function decodeRecoveryKey(text: string): Buffer {
  const chars = text.toUpperCase().replace(/[\s-]/g, "");
  if (chars.length !== KEY_CHARS) {
    throw new ArchiveError("wrong_passphrase", `a recovery key has ${KEY_CHARS} characters, not ${chars.length}`);
  }
  const out = Buffer.alloc(BACKUP_KEY_LENGTH);
  let bits = 0;
  let value = 0;
  let at = 0;
  for (const char of chars) {
    const digit = ALPHABET.indexOf(ALIASES[char] ?? char);
    if (digit < 0) throw new ArchiveError("wrong_passphrase", `a recovery key holds no character "${char}"`);
    value = (value << 5) | digit;
    bits += 5;
    if (bits >= 8) {
      out[at] = (value >>> (bits - 8)) & 255;
      at += 1;
      bits -= 8;
    }
    value &= (1 << bits) - 1;
  }
  if (value !== 0) throw new ArchiveError("wrong_passphrase", "the recovery key has a wrong last character");
  return out;
}
