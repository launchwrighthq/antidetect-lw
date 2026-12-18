// The key of an archive to restore (profile-backup-transfer spec 2.4, D3). A
// passphrase file needs the passphrase. A backup file opens with this install's
// backup key when the key id matches, else with the recovery key the person types.
// An archive error answers 422 with the same code.

import { ArchiveError, backupKeyId, decodeRecoveryKey, type KeyResolver } from "@antidetect/profiles";
import { unprocessable } from "../errors.ts";
import type { ImportCredentials } from "./restoreTypes.ts";

export function restoreKeyResolver(credentials: ImportCredentials, ownBackupKey: () => Promise<Buffer | null>): KeyResolver {
  return async (header) => {
    if (header.keyKind === "passphrase") {
      if (!credentials.passphrase) {
        throw new ArchiveError("wrong_passphrase", "the file is protected with a passphrase; type the passphrase of the export");
      }
      return { kind: "passphrase", passphrase: credentials.passphrase };
    }
    const own = await ownBackupKey();
    if (own && header.keyId && backupKeyId(own).equals(header.keyId)) return { kind: "backup", key: own };
    if (!credentials.recoveryKey) {
      throw new ArchiveError("wrong_passphrase", "the backup was made with another backup key; type the recovery key of that install");
    }
    return { kind: "backup", key: decodeRecoveryKey(credentials.recoveryKey) };
  };
}

export function archiveHttpError(error: unknown): unknown {
  if (error instanceof ArchiveError) return unprocessable(error.message, { code: error.code, cause: error });
  return error;
}
