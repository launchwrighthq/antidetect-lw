// The Backups section of Settings (profile-backup-transfer spec 2.4, 2.14, 2.15,
// board settings-backups.svg). Settings owns the draft and the save; this section
// edits the five backup fields and shows the recovery key on request.

import { useState, type ReactNode } from "react";
import type { AppSettings, BackupIntervalHours } from "../api/types.ts";
import { useCoreClient } from "../app/CoreClientContext.tsx";
import { Button } from "../ui/Button.tsx";
import { Switch } from "../ui/controls.tsx";
import { Banner, Section, SettingList, SettingRow } from "../ui/layout.tsx";
import "./backupSettings.css";

export type BackupFields = Pick<
  AppSettings,
  "backupsEnabled" | "backupIntervalHours" | "backupKeep" | "backupFolder" | "exportFolder"
>;

export const BACKUP_INTERVALS: { hours: BackupIntervalHours; label: string }[] = [
  { hours: 6, label: "Every 6 hours" },
  { hours: 12, label: "Every 12 hours" },
  { hours: 24, label: "Every 24 hours" },
  { hours: 168, label: "Every week" },
];

export const KEEP_MIN = 1;
export const KEEP_MAX = 50;

export function backupFields(settings: AppSettings): BackupFields {
  return {
    backupsEnabled: settings.backupsEnabled,
    backupIntervalHours: settings.backupIntervalHours,
    backupKeep: settings.backupKeep,
    backupFolder: settings.backupFolder,
    exportFolder: settings.exportFolder,
  };
}

// A POSIX path, a Windows drive path or a UNC share.
function isAbsolutePath(path: string): boolean {
  return /^(\/|[A-Za-z]:[\\/]|\\\\)/.test(path);
}

export type BackupErrors = Partial<Record<"backupKeep" | "backupFolder" | "exportFolder", string>>;

export function backupErrors(fields: BackupFields): BackupErrors {
  const errors: BackupErrors = {};
  if (!Number.isInteger(fields.backupKeep) || fields.backupKeep < KEEP_MIN || fields.backupKeep > KEEP_MAX) {
    errors.backupKeep = `Keep ${KEEP_MIN} to ${KEEP_MAX} backups.`;
  }
  if (!isAbsolutePath(fields.backupFolder.trim())) errors.backupFolder = "Type an absolute folder path.";
  if (!isAbsolutePath(fields.exportFolder.trim())) errors.exportFolder = "Type an absolute folder path.";
  return errors;
}

function rowHelp(error: string | undefined, help: string): ReactNode {
  return error ? <span className="field-error">{error}</span> : help;
}

export interface BackupSettingsProps {
  fields: BackupFields;
  errors: BackupErrors;
  onChange(patch: Partial<BackupFields>): void;
}

export function BackupSettings({ fields, errors, onChange }: BackupSettingsProps) {
  return (
    <Section
      title="Backups"
      note="One encrypted file per profile. Another computer opens it only with the recovery key."
    >
      <SettingList>
        <SettingRow label="Scheduled backups" description="Backs up each stopped profile into the backup folder.">
          <Switch
            label="Scheduled backups"
            checked={fields.backupsEnabled}
            onChange={(next) => onChange({ backupsEnabled: next })}
          />
        </SettingRow>
        <SettingRow label="Interval" description="A running profile gets its backup when it stops.">
          <select
            className="backup-interval"
            aria-label="Backup interval"
            value={fields.backupIntervalHours}
            onChange={(event) => onChange({ backupIntervalHours: Number(event.target.value) as BackupIntervalHours })}
          >
            {BACKUP_INTERVALS.map((interval) => (
              <option key={interval.hours} value={interval.hours}>
                {interval.label}
              </option>
            ))}
          </select>
        </SettingRow>
        <SettingRow label="Keep per profile" description={rowHelp(errors.backupKeep, "Older backups are deleted.")}>
          <span className="with-unit">
            <input
              className="input-num"
              aria-label="Backups to keep per profile"
              type="number"
              min={KEEP_MIN}
              max={KEEP_MAX}
              aria-invalid={errors.backupKeep ? "true" : undefined}
              value={Number.isNaN(fields.backupKeep) ? "" : fields.backupKeep}
              onChange={(event) => onChange({ backupKeep: event.target.value === "" ? Number.NaN : Number(event.target.value) })}
            />
            <span className="unit" aria-hidden="true">
              backups
            </span>
          </span>
        </SettingRow>
        <SettingRow
          label="Backup folder"
          description={rowHelp(
            errors.backupFolder,
            "A disk fault that takes this computer's secrets file and this folder loses the backups. Pick a folder on another disk.",
          )}
        >
          <input
            className="backup-path"
            aria-label="Backup folder"
            spellCheck={false}
            aria-invalid={errors.backupFolder ? "true" : undefined}
            value={fields.backupFolder}
            onChange={(event) => onChange({ backupFolder: event.target.value })}
          />
        </SettingRow>
        <RecoveryKeyRow />
        <SettingRow label="Export folder" description={rowHelp(errors.exportFolder, "Where Export saves profile files.")}>
          <input
            className="backup-path"
            aria-label="Export folder"
            spellCheck={false}
            aria-invalid={errors.exportFolder ? "true" : undefined}
            value={fields.exportFolder}
            onChange={(event) => onChange({ exportFolder: event.target.value })}
          />
        </SettingRow>
      </SettingList>
    </Section>
  );
}

function RecoveryKeyRow() {
  const client = useCoreClient();
  const [key, setKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function show() {
    setError(null);
    setBusy(true);
    try {
      setKey(await client.getRecoveryKey());
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="recovery-key-row">
      <SettingRow
        label="Recovery key"
        description="Opens every backup on another computer. Store it away from this one."
      >
        {key === null ? (
          <Button disabled={busy} onClick={show}>
            {busy ? "Reading" : "Show recovery key"}
          </Button>
        ) : (
          <Button onClick={() => setKey(null)}>Hide</Button>
        )}
      </SettingRow>
      {key !== null ? (
        <p className="recovery-key mono" aria-label="Recovery key">
          {key}
        </p>
      ) : null}
      {error ? <Banner tone="danger">{error}</Banner> : null}
    </div>
  );
}
