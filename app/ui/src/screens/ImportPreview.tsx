// Step 2 of the import dialog and its result (profile-backup-transfer spec 2.7 to
// 2.9, board import-preview.svg). The preview names what the file holds and what
// this machine cannot back. A host fit shortfall never blocks the restore.

import { useState, type ReactNode } from "react";
import { CoreApiError } from "../api/client.ts";
import type {
  ClashChoice as ClashValue,
  ImportCredentials,
  ImportPreview,
  RestoreReport,
} from "../api/types.ts";
import { useCoreClient } from "../app/CoreClientContext.tsx";
import { ClashChoice } from "../components/ClashChoice.tsx";
import { HostFitWarning } from "../components/HostFitWarning.tsx";
import { Button } from "../ui/Button.tsx";
import { Banner } from "../ui/layout.tsx";
import { formatBytes } from "../ui/ProgressBar.tsx";

const OS_NAMES: Record<string, string> = { linux: "Linux", win32: "Windows", darwin: "macOS" };

export function osName(platform: string): string {
  return OS_NAMES[platform] ?? platform;
}

function chromeMajor(version: string): string {
  return version.split(".")[0] ?? version;
}

function count(value: number): string {
  return value.toLocaleString("en-US");
}

function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const day = date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  const time = date.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  return `${day}, ${time}`;
}

function textField(body: Record<string, unknown>, key: string): string | null {
  const value = body[key];
  return typeof value === "string" ? value : null;
}

// The words for each import error code of spec 2.13. An unknown code shows the core message.
export function importErrorText(error: unknown, keyKind: "passphrase" | "recoveryKey"): string {
  if (!(error instanceof CoreApiError)) return error instanceof Error ? error.message : String(error);
  switch (error.code) {
    case "wrong_passphrase":
      return keyKind === "passphrase"
        ? "This passphrase does not open the file."
        : "This recovery key does not open the file.";
    case "not_a_profile_file":
      return "This is not a profile file. Pick a .adprofile or .adbackup file.";
    case "archive_damaged":
      return "The file is damaged or cut short. Nothing is written.";
    case "engine_too_old": {
      const archive = textField(error.fields, "archiveEngine");
      const target = textField(error.fields, "targetEngine");
      if (archive === null || target === null) return error.message;
      return `The file comes from engine ${archive}, newer than the newest installed engine ${target}. Install a newer engine first.`;
    }
    case "disk_full":
      return "This computer has not enough free disk space for the profile.";
    case "profile_running":
      return "The profile on this computer is running. Stop it, or pick Keep both.";
    default:
      return error.message;
  }
}

function deviceLine(device: ImportPreview["device"]): string {
  const chrome =
    device.targetChromeVersion === null
      ? `Chrome ${chromeMajor(device.chromeVersion)}`
      : `Chrome ${chromeMajor(device.chromeVersion)} in the file, Chrome ${chromeMajor(device.targetChromeVersion)} on this computer`;
  return `${device.label}, ${device.os}, ${chrome}`;
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </>
  );
}

function PreviewFacts({ preview }: { preview: ImportPreview }) {
  return (
    <dl className="import-facts">
      <Fact label="Profile">{preview.profileName}</Fact>
      <Fact label="Device">{deviceLine(preview.device)}</Fact>
      {preview.preset ? <Fact label="Preset">{preview.preset.label}</Fact> : null}
      <Fact label="Made on">
        {osName(preview.sourceOs)}, {formatTime(preview.createdAt)}
      </Fact>
      <Fact label="Size">
        {formatBytes(preview.totalFileSize)}, {count(preview.cookieCount)} cookies
      </Fact>
      <Fact label="Proxy">{preview.proxy ? preview.proxy.summary : "None"}</Fact>
      <Fact label="Secrets">{preview.secretNames.length > 0 ? preview.secretNames.join(", ") : "None"}</Fact>
    </dl>
  );
}

function PreviewNotes({ preview }: { preview: ImportPreview }) {
  const passwordsStay = preview.otherInstall && preview.savedPasswordCount > 0;
  return (
    <>
      {preview.device.state === "carried" ? (
        <Banner tone="ok">This device is not on this machine. The file carries it.</Banner>
      ) : null}
      {preview.preset?.state === "carried" ? (
        <Banner tone="ok">This hardware preset is not on this machine. The file carries it.</Banner>
      ) : null}
      {preview.sourceOs !== preview.targetOs ? (
        <Banner tone="ok">
          The file comes from {osName(preview.sourceOs)}. This computer runs {osName(preview.targetOs)}. The
          profile keeps its device.
        </Banner>
      ) : null}
      {passwordsStay ? (
        <Banner tone="warn">
          {count(preview.savedPasswordCount)} saved passwords stay behind. Saved passwords move only within one
          computer.
        </Banner>
      ) : null}
    </>
  );
}

export interface ImportPreviewStepProps {
  file: File;
  credentials: ImportCredentials;
  preview: ImportPreview;
  onBack(): void;
  onRestored(report: RestoreReport): void;
}

export function ImportPreviewStep({ file, credentials, preview: initial, onBack, onRestored }: ImportPreviewStepProps) {
  const client = useCoreClient();
  const [preview, setPreview] = useState(initial);
  // Keep both is preselected for a file import (spec 2.9).
  const [choice, setChoice] = useState<ClashValue>("copy");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const taken = preview.clash.state === "taken";

  async function restore() {
    setError(null);
    setBusy(true);
    try {
      onRestored(await client.importProfile(file, credentials, taken ? choice : undefined));
    } catch (caught) {
      const clash = caught instanceof CoreApiError && caught.code === "profile_exists" ? caught.fields.preview : null;
      if (clash) setPreview(clash as ImportPreview);
      else setError(importErrorText(caught, credentials.recoveryKey === undefined ? "passphrase" : "recoveryKey"));
      setBusy(false);
    }
  }

  return (
    <div className="import-dialog">
      <div className="import-preview">
        <div className="import-column">
          <PreviewFacts preview={preview} />
          <PreviewNotes preview={preview} />
        </div>
        <div className="import-column">
          <HostFitWarning device={{ shortfalls: preview.shortfalls, complete: true }} />
          {taken ? (
            <div className="import-clash">
              <p className="import-clash-title">A profile with this id is already on this computer.</p>
              <ClashChoice
                value={choice}
                onChange={setChoice}
                profileName={preview.clash.existingName ?? preview.profileName}
                running={preview.clash.running}
              />
            </div>
          ) : null}
        </div>
      </div>
      {error ? <Banner tone="danger">{error}</Banner> : null}
      <div className="import-foot">
        <Button disabled={busy} onClick={onBack}>
          Back
        </Button>
        <Button variant="primary" disabled={busy || preview.engine.tooOld} onClick={restore}>
          {busy ? "Restoring" : "Restore profile"}
        </Button>
      </div>
    </div>
  );
}

function secretLines(report: RestoreReport): string[] {
  return [
    ...report.secretsKept.map((name) => `${name} kept, this computer has one`),
    ...report.secretsWritten.map((name) => `${name} written`),
  ];
}

export function RestoreResult({ report, onDone }: { report: RestoreReport; onDone(): void }) {
  const secrets = secretLines(report);
  return (
    <div className="import-dialog">
      <Banner tone="ok">Restored {report.restoredName}.</Banner>
      <dl className="import-facts import-report">
        <Fact label="Cookies">
          {report.otherInstall ? `${count(report.cookiesQueued)} go in at the first start` : "Kept as files"}
        </Fact>
        <Fact label="Secrets">
          {secrets.length > 0 ? (
            <ul className="import-lines">
              {secrets.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          ) : (
            "None"
          )}
        </Fact>
        <Fact label="Saved passwords">
          {report.passwordsLeftBehind > 0
            ? `${count(report.passwordsLeftBehind)} stayed behind`
            : report.otherInstall
              ? "None in the file"
              : "Kept"}
        </Fact>
      </dl>
      <div className="import-foot">
        <Button variant="primary" onClick={onDone}>
          Done
        </Button>
      </div>
    </div>
  );
}
