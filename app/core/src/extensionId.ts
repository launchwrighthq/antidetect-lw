// Chrome extension ids (profile-extensions spec 2.3): the first 32 hex digits of the SHA-256 of
// the DER public key, with 0 to f mapped to a to p (components/crx_file/id_util.cc).

import { createHash } from "node:crypto";

export const EXTENSION_ID_PATTERN = /^[a-p]{32}$/;

export function extensionIdFromHex(hex: string): string {
  return [...hex.toLowerCase()].map((digit) => String.fromCharCode(97 + Number.parseInt(digit, 16))).join("");
}

export function extensionIdFromPublicKey(der: Buffer): string {
  return extensionIdFromHex(createHash("sha256").update(der).digest("hex").slice(0, 32));
}
