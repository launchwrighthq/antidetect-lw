// The backup key of profile-backup-transfer spec 2.4 (D3): 32 random bytes in
// the keychain under backup/key, stored as hex. Made at the first backup or the
// first recovery key request. A passphrase never comes here.

import { randomBytes } from "node:crypto";
import type { KeychainStore } from "@antidetect/proxy";

export const BACKUP_KEY_NAME = "backup/key";
const KEY_BYTES = 32;

export async function loadBackupKey(keychain: KeychainStore): Promise<Buffer | null> {
  const stored = await keychain.get(BACKUP_KEY_NAME);
  if (stored === null) return null;
  if (!/^[0-9a-f]{64}$/.test(stored)) {
    throw new Error(`the keychain entry ${BACKUP_KEY_NAME} is not ${KEY_BYTES} bytes of hex; restore it from the recovery key`);
  }
  return Buffer.from(stored, "hex");
}

// Two core processes can race on the first key. The second set wins in the
// keychain file, so each reads the key back after its write and uses that one.
export async function ensureBackupKey(keychain: KeychainStore): Promise<Buffer> {
  const existing = await loadBackupKey(keychain);
  if (existing) return existing;
  await keychain.set(BACKUP_KEY_NAME, randomBytes(KEY_BYTES).toString("hex"));
  const stored = await loadBackupKey(keychain);
  if (!stored) throw new Error(`the keychain lost ${BACKUP_KEY_NAME} right after its write`);
  return stored;
}
