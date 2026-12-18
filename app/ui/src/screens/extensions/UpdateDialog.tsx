// The two confirmations of an update (extensions spec 2.9). Review lists what a new version adds
// and applies it with acceptPermissions (R9). Roll back swaps to the previous version and says
// that an older version can fail to read newer data.

import { useState } from "react";
import type { ExtensionSummary } from "../../api/types.ts";
import { useCoreClient } from "../../app/CoreClientContext.tsx";
import { Button } from "../../ui/Button.tsx";
import { Dialog } from "../../ui/Dialog.tsx";
import { Banner } from "../../ui/layout.tsx";

export const ROLLBACK_WARNING = "An older version can fail to read data that a newer version wrote.";

export interface UpdateDialogProps {
  mode: "review" | "rollback";
  entry: ExtensionSummary;
  onClose(): void;
  onDone(summary: ExtensionSummary): void;
}

export function UpdateDialog({ mode, entry, onClose, onDone }: UpdateDialogProps) {
  const client = useCoreClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const review = mode === "review";

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      onDone(review ? await client.applyExtensionUpdate(entry.id, true) : await client.rollbackExtension(entry.id));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
      setBusy(false);
    }
  }

  const title = review
    ? `Review ${entry.name} ${entry.availableVersion ?? ""}`.trim()
    : `Roll back ${entry.name}`;

  return (
    <Dialog
      title={title}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={busy} onClick={() => void confirm()}>
            {review ? "Accept and update" : "Roll back"}
          </Button>
        </>
      }
    >
      {review ? (
        <>
          <p className="ext-dialog-lead">
            Version {entry.availableVersion} asks for more than {entry.version}. Profiles keep {entry.version} until
            you accept.
          </p>
          <ul className="ext-review-list" aria-label="Added permissions">
            {(entry.reviewPermissions ?? []).map((permission) => (
              <li key={permission} className="mono">
                {permission}
              </li>
            ))}
          </ul>
          <p className="ext-footnote">Each profile loads the new version at its next launch.</p>
        </>
      ) : (
        <>
          <p className="ext-dialog-lead">
            Profiles load {entry.previousVersion} instead of {entry.version} at their next launch.
          </p>
          <Banner tone="warn">{ROLLBACK_WARNING}</Banner>
        </>
      )}
      {error ? <Banner tone="danger">{error}</Banner> : null}
    </Dialog>
  );
}
