// The import dialog behind the top-bar Import button (profile-backup-transfer
// spec 2.4, 2.13, board import-dialog.svg). Step 1 takes the file and its key,
// and previews the first 8 MiB. Step 2 is the preview, then the result. The key
// stays in this component's state and goes only to the core.

import { useState } from "react";
import type { ImportCredentials, ImportPreview, RestoreReport } from "../api/types.ts";
import { CoreApiError } from "../api/client.ts";
import { useCoreClient } from "../app/CoreClientContext.tsx";
import { Button } from "../ui/Button.tsx";
import { Field } from "../ui/controls.tsx";
import { Banner } from "../ui/layout.tsx";
import { importErrorText, ImportPreviewStep, RestoreResult } from "./ImportPreview.tsx";
import "./importDialog.css";

export interface ImportDialogProps {
  onImported(report: RestoreReport): void;
  onCancel?(): void;
}

type KeyKind = "passphrase" | "recoveryKey";

type Step =
  | { kind: "pick" }
  | { kind: "preview"; file: File; credentials: ImportCredentials; preview: ImportPreview }
  | { kind: "done"; report: RestoreReport };

function isBackupFile(file: File): boolean {
  return file.name.toLowerCase().endsWith(".adbackup");
}

export function ImportDialog({ onImported, onCancel }: ImportDialogProps) {
  const [step, setStep] = useState<Step>({ kind: "pick" });
  if (step.kind === "done") return <RestoreResult report={step.report} onDone={() => onImported(step.report)} />;
  // Step 1 stays mounted behind the preview, so Back finds the file and the key as they were.
  return (
    <>
      <PickStep
        hidden={step.kind !== "pick"}
        onCancel={onCancel}
        onPreview={(file, credentials, preview) => setStep({ kind: "preview", file, credentials, preview })}
      />
      {step.kind === "preview" ? (
        <ImportPreviewStep
          file={step.file}
          credentials={step.credentials}
          preview={step.preview}
          onBack={() => setStep({ kind: "pick" })}
          onRestored={(report) => setStep({ kind: "done", report })}
        />
      ) : null}
    </>
  );
}

interface PickStepProps {
  hidden: boolean;
  onCancel?(): void;
  onPreview(file: File, credentials: ImportCredentials, preview: ImportPreview): void;
}

function PickStep({ hidden, onCancel, onPreview }: PickStepProps) {
  const client = useCoreClient();
  const [file, setFile] = useState<File | null>(null);
  const [keyKind, setKeyKind] = useState<KeyKind>("passphrase");
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [keyError, setKeyError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // A backup of this install opens with its own key, so the recovery key may stay empty.
  const ready = file !== null && (keyKind === "recoveryKey" || key.length > 0);

  function pickFile(next: File | null) {
    setFile(next);
    setError(null);
    setKeyError(null);
    if (next !== null) setKeyKind(isBackupFile(next) ? "recoveryKey" : "passphrase");
  }

  function switchKey() {
    setKeyKind(keyKind === "passphrase" ? "recoveryKey" : "passphrase");
    setKey("");
    setKeyError(null);
  }

  async function next() {
    if (file === null) return;
    const credentials: ImportCredentials =
      keyKind === "passphrase" ? { passphrase: key } : key.trim() === "" ? {} : { recoveryKey: key.trim() };
    setError(null);
    setKeyError(null);
    setBusy(true);
    try {
      onPreview(file, credentials, await client.previewImport(file, credentials));
    } catch (caught) {
      const text = importErrorText(caught, keyKind);
      if (caught instanceof CoreApiError && caught.code === "wrong_passphrase") setKeyError(text);
      else setError(text);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="import-dialog" hidden={hidden}>
      <p className="muted import-lead">
        Pick a profile file (.adprofile) or a backup (.adbackup), and type the passphrase it was exported with.
      </p>
      <input
        type="file"
        accept=".adprofile,.adbackup"
        aria-label="Profile file"
        onChange={(event) => pickFile(event.target.files?.[0] ?? null)}
      />
      {keyKind === "passphrase" ? (
        <Field label="Passphrase" error={keyError}>
          <input
            type="password"
            autoComplete="off"
            value={key}
            aria-invalid={keyError ? "true" : undefined}
            onChange={(event) => setKey(event.target.value)}
          />
        </Field>
      ) : (
        <Field
          label="Recovery key"
          hint="Leave it empty for a backup of this computer."
          error={keyError}
        >
          <input
            className="mono"
            autoComplete="off"
            spellCheck={false}
            placeholder="XXXX-XXXX-XXXX-XXXX"
            value={key}
            aria-invalid={keyError ? "true" : undefined}
            onChange={(event) => setKey(event.target.value)}
          />
        </Field>
      )}
      <button type="button" className="import-switch" onClick={switchKey}>
        {keyKind === "passphrase" ? "Use a recovery key instead" : "Use a passphrase instead"}
      </button>
      {error ? <Banner tone="danger">{error}</Banner> : null}
      <div className="import-foot">
        {onCancel ? (
          <Button disabled={busy} onClick={onCancel}>
            Cancel
          </Button>
        ) : null}
        <Button variant="primary" disabled={!ready || busy} onClick={next}>
          {busy ? "Reading" : "Next"}
        </Button>
      </div>
    </div>
  );
}
