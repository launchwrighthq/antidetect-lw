// ctx.randomString: a cryptographic random string with no modulo bias.

import { randomBytes as cryptoRandomBytes } from "node:crypto";
import { ScriptError } from "./errors.ts";

export type RandomBytes = (count: number) => Uint8Array;

export const DEFAULT_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
const MAX_LENGTH = 4096;

export const defaultRandomBytes: RandomBytes = (count) => cryptoRandomBytes(count);

export function randomString(length: number, alphabet: string | undefined, randomBytes: RandomBytes): string {
  if (!Number.isInteger(length) || length < 1 || length > MAX_LENGTH) {
    throw new ScriptError(`ctx.randomString length ${String(length)} is not an integer from 1 to ${MAX_LENGTH}.`);
  }
  const chars = Array.from(alphabet ?? DEFAULT_ALPHABET);
  if (chars.length < 2 || chars.length > 256) {
    throw new ScriptError(`ctx.randomString alphabet has ${chars.length} characters. Give 2 to 256 characters.`);
  }
  // Bytes at or over the limit are dropped, so each character has the same chance.
  const limit = 256 - (256 % chars.length);
  const picked: string[] = [];
  while (picked.length < length) {
    for (const byte of randomBytes(length * 2)) {
      if (byte < limit && picked.length < length) picked.push(chars[byte % chars.length] as string);
    }
  }
  return picked.join("");
}
