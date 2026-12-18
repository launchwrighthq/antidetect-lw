// The export dialog of the tile menu (profile-backup-transfer spec 2.4, 2.10, 2.13, 2.15 and the
// export-dialog board). States: the form, the job progress, done and failed. A running profile
// shows its banner in the form and offers Stop and export, from the open when the tile says it
// runs, else after a 409 profile_running. The passphrase stays in this component only.

import { useState } from "react";
import { CoreApiError } from "../api/client.ts";
import type { TransferJob } from "../api/types.ts";
import { useCoreClient } from "../app/CoreClientContext.tsx";
import { useAsync } from "../app/useAsync.ts";
import { Button } from "../ui/Button.tsx";
import { Field } from "../ui/controls.tsx";
import { Dialog } from "../ui/Dialog.tsx";
import { Banner } from "../ui/layout.tsx";
import { formatBytes } from "../ui/ProgressBar.tsx";
import { JobProgress, jobError, useTransferJob } from "./transferJob.tsx";

const MIN_PASSPHRASE = 12;

export interface ExportDialogProps {
  profileId: string;
  profileName: string;
  // The tile status at open: a running profile skips the request that would answer 409.
  running: boolean;
  // A started job, so the list shows the busy chip at once.
  onStarted(): void;
  onClose(): void;
}

type Phase =
  | { kind: "form" }
  | { kind: "progress"; job: TransferJob }
  | { kind: "done"; job: TransferJob }
  | { kind: "failed"; message: string };

export function ExportDialog({ profileId, profileName, running: runningAtOpen, onStarted, onClose }: ExportDialogProps) {
  const client = useCoreClient();
  const settings = useAsync(() => client.getSettings(), [client]);
  const estimate = useAsync(() => client.getExportSize(profileId), [client, profileId]);
  const [phase, setPhase] = useState<Phase>({ kind: "form" });
  const [running, setRunning] = useState(runningAtOpen);
  const [passphrase, setPassphrase] = useState("");
  const [repeat, setRepeat] = useState("");
  const [includeSecrets, setIncludeSecrets] = useState(true);
  const [attempted, setAttempted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);

  const job = useTransferJob(phase.kind === "progress" ? phase.job : null, {
    onEnd(ended) {
      setPassphrase("");
      setRepeat("");
      setPhase(ended.state === "done" ? { kind: "done", job: ended } : { kind: "failed", message: jobError(ended) });
    },
    onError(error) {
      setPhase({ kind: "failed", message: error.message });
    },
  });

  const shortError = attempted && passphrase.length < MIN_PASSPHRASE ? "Use 12 characters or more." : null;
  const repeatError = attempted && shortError === null && repeat !== passphrase ? "The two passphrases differ." : null;

  async function startExport(stopFirst: boolean) {
    setStartError(null);
    setBusy(true);
    try {
      if (stopFirst) await client.stopProfile(profileId);
      const started = await client.exportProfile(profileId, { passphrase, includeSecrets });
      setPhase({ kind: "progress", job: started });
      onStarted();
    } catch (error) {
      if (error instanceof CoreApiError && error.code === "profile_running") setRunning(true);
      else setStartError(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  function submit() {
    setAttempted(true);
    if (passphrase.length < MIN_PASSPHRASE || repeat !== passphrase) return;
    void startExport(running);
  }

  const footer = (() => {
    switch (phase.kind) {
      case "form":
        return (
          <>
            <Button onClick={onClose}>Cancel</Button>
            <Button variant="primary" disabled={busy} onClick={submit}>
              {running ? "Stop and export" : "Export"}
            </Button>
          </>
        );
      case "progress":
        return <Button onClick={onClose}>Close</Button>;
      case "done":
        return (
          <Button variant="primary" onClick={onClose}>
            Done
          </Button>
        );
      case "failed":
        return (
          <>
            <Button onClick={onClose}>Close</Button>
            <Button variant="primary" onClick={() => setPhase({ kind: "form" })}>
              Try again
            </Button>
          </>
        );
    }
  })();

  return (
    <Dialog title={`Export ${profileName}`} onClose={onClose} footer={footer}>
      {phase.kind === "form" ? (
        <>
          {running ? (
            <Banner tone="warn">
              {profileName} is running. Stop it to export: the browser writes its cookies when it closes.
            </Banner>
          ) : null}
          <Field
            label="Passphrase"
            hint="12 characters or more. Nobody can open the file without it, and it cannot be recovered."
            error={shortError}
          >
            <input
              type="password"
              autoComplete="new-password"
              value={passphrase}
              aria-invalid={shortError !== null}
              onChange={(event) => setPassphrase(event.target.value)}
            />
          </Field>
          <Field label="Repeat the passphrase" error={repeatError}>
            <input
              type="password"
              autoComplete="new-password"
              value={repeat}
              aria-invalid={repeatError !== null}
              onChange={(event) => setRepeat(event.target.value)}
              onKeyDown={(event) => event.key === "Enter" && submit()}
            />
          </Field>
          <label className="check-row">
            <input
              type="checkbox"
              checked={includeSecrets}
              onChange={(event) => setIncludeSecrets(event.target.checked)}
            />
            <span className="check-text">
              <span>Include proxy secrets</span>
              <span className="check-help">The proxy password and the provider keys this proxy reads.</span>
            </span>
          </label>
          <dl className="transfer-facts">
            <dt>Saved to</dt>
            <dd className="mono">{settings.state.status === "ready" ? settings.state.data.exportFolder : "Reading"}</dd>
            <dt>Size</dt>
            <dd>{estimate.state.status === "ready" ? `About ${formatBytes(estimate.state.data)} before compression` : "Reading"}</dd>
            <dt>Left out</dt>
            <dd>Caches, GPU caches and crash data</dd>
          </dl>
          {startError ? <Banner tone="danger">{startError}</Banner> : null}
        </>
      ) : null}
      {phase.kind === "progress" ? (
        <JobProgress label="Exporting" job={job ?? phase.job}>
          Closing this dialog keeps the export running. The profile cannot launch until it ends.
        </JobProgress>
      ) : null}
      {phase.kind === "done" ? (
        <>
          <Banner tone="ok">Exported. Keep the passphrase with the file: the app cannot open it without one.</Banner>
          <dl className="transfer-facts">
            <dt>File</dt>
            <dd className="mono">{phase.job.path}</dd>
            {phase.job.size !== null ? (
              <>
                <dt>Size</dt>
                <dd>{formatBytes(phase.job.size)}</dd>
              </>
            ) : null}
          </dl>
        </>
      ) : null}
      {phase.kind === "failed" ? <Banner tone="danger">{phase.message}</Banner> : null}
    </Dialog>
  );
}
