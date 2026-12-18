// The backups dialog of one profile (profile-backup-transfer spec 2.9, 2.14 and the
// backups-dialog board). The list shows the backups newest first with Restore and Delete, the
// schedule line and Back up now, which works on a running profile (live-backup spec 2.8).
// Restore opens the clash choice with Replace preselected.

import { useState } from "react";
import { CoreApiError } from "../api/client.ts";
import type {
  AppSettings,
  BackupKind,
  ClashChoice as ClashValue,
  ProfileBackup,
  RestoreReport,
  TransferJob,
} from "../api/types.ts";
import { useCoreClient } from "../app/CoreClientContext.tsx";
import { useAsync } from "../app/useAsync.ts";
import { ClashChoice } from "../components/ClashChoice.tsx";
import { Button } from "../ui/Button.tsx";
import { Dialog } from "../ui/Dialog.tsx";
import { Banner } from "../ui/layout.tsx";
import { formatBytes } from "../ui/ProgressBar.tsx";
import { JobProgress, jobError, useTransferJob } from "./transferJob.tsx";

export interface BackupsDialogProps {
  profileId: string;
  profileName: string;
  onClose(): void;
}

type Note = { tone: "ok" | "warn" | "danger"; text: string } | null;

const kindLabels: Record<BackupKind, string> = {
  scheduled: "Scheduled",
  manual: "Manual",
  "before-restore": "Before restore",
};

const dateFormat = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

export function formatBackupTime(iso: string): string {
  return dateFormat.format(new Date(iso));
}

export function BackupsDialog({ profileId, profileName, onClose }: BackupsDialogProps) {
  const [restoring, setRestoring] = useState<ProfileBackup | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  if (restoring !== null) {
    return (
      <RestoreView
        backup={restoring}
        onClose={onClose}
        onBack={() => {
          setRestoring(null);
          setReloadToken((token) => token + 1);
        }}
      />
    );
  }
  return (
    <ListView
      profileId={profileId}
      profileName={profileName}
      reloadToken={reloadToken}
      onClose={onClose}
      onRestore={setRestoring}
    />
  );
}

interface ListViewProps extends BackupsDialogProps {
  reloadToken: number;
  onRestore(backup: ProfileBackup): void;
}

function ListView({ profileId, profileName, reloadToken, onClose, onRestore }: ListViewProps) {
  const client = useCoreClient();
  const data = useAsync(
    async () => {
      const [backups, settings] = await Promise.all([client.listBackups(profileId), client.getSettings()]);
      return { backups, settings };
    },
    [client, profileId, reloadToken],
  );
  const [started, setStarted] = useState<TransferJob | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<Note>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);

  const job = useTransferJob(started, {
    onEnd(ended) {
      setStarted(null);
      setNote(ended.state === "done" ? { tone: "ok", text: "Backed up." } : { tone: "danger", text: jobError(ended) });
      data.reload();
    },
    onError(error) {
      setStarted(null);
      setNote({ tone: "danger", text: error.message });
    },
  });

  async function backUp() {
    setNote(null);
    setBusy(true);
    try {
      setStarted(await client.backUpProfile(profileId));
    } catch (error) {
      setNote({ tone: "danger", text: error instanceof Error ? error.message : String(error) });
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    setNote(null);
    setConfirmId(null);
    try {
      await client.deleteBackup(id);
      data.reload();
    } catch (error) {
      setNote({ tone: "danger", text: error instanceof Error ? error.message : String(error) });
    }
  }

  const footer = (
    <>
      <Button onClick={onClose}>Close</Button>
      <Button variant="primary" disabled={busy || started !== null} onClick={() => void backUp()}>
        Back up now
      </Button>
    </>
  );

  return (
    <Dialog title={`Backups of ${profileName}`} onClose={onClose} footer={footer}>
      {data.state.status === "ready" && data.state.data.backups.length > 0 ? (
        <p className="backup-schedule">{scheduleLine(data.state.data.settings)}</p>
      ) : null}
      {started !== null ? <JobProgress label="Backing up" job={job ?? started} /> : null}
      {note ? <Banner tone={note.tone}>{note.text}</Banner> : null}
      {data.state.status === "loading" ? <p className="muted">Reading the backups</p> : null}
      {data.state.status === "error" ? <Banner tone="danger">{data.state.error.message}</Banner> : null}
      {data.state.status === "ready" && data.state.data.backups.length === 0 ? (
        <div className="backup-empty">
          <p className="backup-empty-title">No backups yet.</p>
          <p className="backup-empty-text">Turn on scheduled backups in Settings, or back up now.</p>
        </div>
      ) : null}
      {data.state.status === "ready" && data.state.data.backups.length > 0 ? (
        <ul className="backup-list" aria-label="Backups">
          {data.state.data.backups.map((backup) => (
            <BackupRow
              key={backup.id}
              backup={backup}
              confirming={confirmId === backup.id}
              onRestore={() => onRestore(backup)}
              onDelete={() => setConfirmId(backup.id)}
              onCancelDelete={() => setConfirmId(null)}
              onConfirmDelete={() => void remove(backup.id)}
            />
          ))}
        </ul>
      ) : null}
    </Dialog>
  );
}

interface BackupRowProps {
  backup: ProfileBackup;
  confirming: boolean;
  onRestore(): void;
  onDelete(): void;
  onCancelDelete(): void;
  onConfirmDelete(): void;
}

function BackupRow({ backup, confirming, onRestore, onDelete, onCancelDelete, onConfirmDelete }: BackupRowProps) {
  const when = formatBackupTime(backup.createdAt);
  return (
    <li className="backup-row" aria-label={when}>
      <div className="backup-text">
        <span className="backup-time">{when}</span>
        <span className="backup-meta">
          {kindLabels[backup.kind]}
          {backup.live ? ", Live copy" : ""}, {formatBytes(backup.size)}
        </span>
      </div>
      <div className="actions">
        {confirming ? (
          <>
            <span className="backup-confirm">Delete this backup?</span>
            <Button size="sm" onClick={onCancelDelete}>
              Cancel
            </Button>
            <Button size="sm" variant="danger" onClick={onConfirmDelete}>
              Delete backup
            </Button>
          </>
        ) : (
          <>
            <Button size="sm" onClick={onRestore}>
              Restore
            </Button>
            <Button size="sm" variant="danger" onClick={onDelete}>
              Delete
            </Button>
          </>
        )}
      </div>
    </li>
  );
}

interface RestoreViewProps {
  backup: ProfileBackup;
  onClose(): void;
  onBack(): void;
}

function RestoreView({ backup, onClose, onBack }: RestoreViewProps) {
  const client = useCoreClient();
  const preview = useAsync(() => client.getBackupPreview(backup.id), [client, backup.id]);
  const [choice, setChoice] = useState<ClashValue>("replace");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<RestoreReport | null>(null);

  const clash = preview.state.status === "ready" ? preview.state.data.clash : null;
  const blocked = clash === null || (clash.state === "taken" && choice === "replace" && clash.running);

  async function restore() {
    setError(null);
    setBusy(true);
    try {
      setReport(await client.restoreBackup(backup.id, choice));
    } catch (caught) {
      setError(
        caught instanceof CoreApiError && caught.code === "profile_running"
          ? `Stop ${backup.profileName} first: Replace needs the profile stopped.`
          : caught instanceof Error
            ? caught.message
            : String(caught),
      );
    } finally {
      setBusy(false);
    }
  }

  const footer =
    report !== null ? (
      <Button variant="primary" onClick={onBack}>
        Done
      </Button>
    ) : (
      <>
        <Button onClick={onBack}>Cancel</Button>
        <Button variant="primary" disabled={busy || blocked} onClick={() => void restore()}>
          Restore
        </Button>
      </>
    );

  return (
    <Dialog title="Restore a backup" onClose={onClose} footer={footer}>
      <p className="restore-subject">
        {backup.profileName} from {formatBackupTime(backup.createdAt)}
      </p>
      {preview.state.status === "loading" ? <p className="muted">Reading the backup</p> : null}
      {preview.state.status === "error" ? <Banner tone="danger">{preview.state.error.message}</Banner> : null}
      {report === null && clash !== null && clash.state === "taken" ? (
        <ClashChoice
          value={choice}
          onChange={setChoice}
          profileName={clash.existingName ?? backup.profileName}
          running={clash.running}
        />
      ) : null}
      {report === null && clash !== null && clash.state === "free" ? (
        <p className="muted">The profile comes back with its id and name.</p>
      ) : null}
      {error ? <Banner tone="danger">{error}</Banner> : null}
      {report !== null ? (
        <Banner tone="ok">
          Restored {report.restoredName}.
          {report.safetyBackupId !== null ? " The state before the restore is in the backup list." : ""}
        </Banner>
      ) : null}
    </Dialog>
  );
}

function scheduleLine(settings: AppSettings): string {
  if (!settings.backupsEnabled) return "Scheduled backups are off. Turn them on in Settings.";
  const every = settings.backupIntervalHours === 168 ? "Every week" : `Every ${settings.backupIntervalHours} hours`;
  return `${every}, newest ${settings.backupKeep} kept. Change it in Settings.`;
}
