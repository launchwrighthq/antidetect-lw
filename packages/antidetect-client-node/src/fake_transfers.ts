// The export file and the import of the fakes. A fake export file holds a header line and the
// profile id, so FakeClient.importProfile finds the profile again. The fakes check no passphrase.

import { NotAProfileFile, ProfileExists } from "./errors.ts";
import type { OnClash } from "./transfers.ts";
import type { ImportPreview, RestoreReport } from "./types/results.ts";

const FAKE_EXPORT_HEADER = "antidetect-fake-export\n";

export interface FakeImport {
  profileId: string;
  keyKind: ImportPreview["keyKind"];
  taken: boolean;
  onClash: OnClash | undefined;
  preview: boolean;
  /** The id of the restored profile for onClash "copy". */
  copyId: string;
}

export function exportBytes(profileId: string): Buffer {
  return Buffer.from(FAKE_EXPORT_HEADER + profileId);
}

export function archivedProfileId(data: Buffer): string {
  const text = data.toString("utf8");
  if (!text.startsWith(FAKE_EXPORT_HEADER)) throw new NotAProfileFile("not_a_profile_file", "the file is not a fake export of FakeSession.export", 422);
  return text.slice(FAKE_EXPORT_HEADER.length);
}

/** The preview, or the report with restoredId. A taken id without onClash throws ProfileExists. */
export function importAnswer(request: FakeImport): ImportPreview | RestoreReport {
  const { profileId, keyKind, taken, onClash, preview, copyId } = request;
  const answer: ImportPreview = {
    profileId,
    profileName: profileId,
    keyKind,
    device: { id: "fake-device", label: "Fake device", os: "linux", chromeVersion: "0", targetChromeVersion: null, state: "present" },
    preset: null,
    sourceOs: "linux",
    targetOs: "linux",
    createdAt: new Date().toISOString(),
    totalFileSize: 0,
    cookieCount: 0,
    savedPasswordCount: 0,
    otherInstall: false,
    proxy: null,
    secretNames: [],
    clash: { state: taken ? "taken" : "free", existingName: taken ? profileId : null, running: false },
    shortfalls: [],
    engine: { archive: "0", target: "0", tooOld: false },
  };
  if (preview) return answer;
  if (taken && onClash === undefined) throw new ProfileExists("profile_exists", `profile ${profileId} already exists; pass onClash`, 409);
  const restored = taken && onClash === "copy" ? copyId : profileId;
  return {
    ...answer,
    restoredId: restored,
    restoredName: restored,
    onClash: onClash ?? null,
    safetyBackupId: null,
    cookiesQueued: 0,
    secretsWritten: [],
    secretsKept: [],
    passwordsLeftBehind: 0,
  };
}
