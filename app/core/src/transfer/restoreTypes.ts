// The shapes of an import preview and a restore report (profile-backup-transfer
// spec 2.13). The HTTP layer and the UI mirror them.

export type ClashChoice = "replace" | "copy";

export interface ImportCredentials {
  passphrase?: string;
  recoveryKey?: string;
}

export type CarryState = "present" | "carried";

export interface ImportPreview {
  profileId: string;
  profileName: string;
  keyKind: "passphrase" | "backup";
  device: {
    id: string;
    label: string;
    os: string;
    chromeVersion: string;
    // The version the target catalog renders, when it differs from the archive.
    targetChromeVersion: string | null;
    state: CarryState;
  };
  preset: { id: string; label: string; state: CarryState } | null;
  sourceOs: string;
  targetOs: string;
  createdAt: string;
  totalFileSize: number;
  cookieCount: number;
  savedPasswordCount: number;
  otherInstall: boolean;
  proxy: { source: "static" | "provider" | "script"; summary: string } | null;
  secretNames: string[];
  clash: { state: "free" | "taken"; existingName: string | null; running: boolean };
  shortfalls: string[];
  engine: { archive: string; target: string; tooOld: boolean };
}

export interface RestoreReport extends ImportPreview {
  restoredId: string;
  restoredName: string;
  onClash: ClashChoice | null;
  safetyBackupId: string | null;
  cookiesQueued: number;
  secretsWritten: string[];
  secretsKept: string[];
  passwordsLeftBehind: number;
}

// The steps of 2.12 that a test can fail through the failAt dependency.
export const RESTORE_STEPS = [
  "extract",
  "installDrop",
  "safetyBackup",
  "rows",
  "secrets",
  "cookies",
  "rename",
  "commit",
] as const;

export type RestoreStep = (typeof RESTORE_STEPS)[number];
