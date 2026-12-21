// The add-from-file dialog (extensions spec 2.6, D5; marketplace spec 2.2). Two local tabs pick the
// source: a .crx file or a folder path. A store extension installs from the Extensions screen.
// Preview stages and verifies the package; the dialog then shows the permissions, the reach, the
// warnings and any refusal before Add to library commits it. In replace mode (2.9, R11) it stages
// a new .crx or folder for one existing entry.

import { useState } from "react";
import type { ExtensionSummary, StagedExtension } from "../../api/types.ts";
import { useCoreClient } from "../../app/CoreClientContext.tsx";
import { Button } from "../../ui/Button.tsx";
import { Field } from "../../ui/controls.tsx";
import { Dialog } from "../../ui/Dialog.tsx";
import { Banner } from "../../ui/layout.tsx";
import { Tabs, type TabItem } from "../../ui/Tabs.tsx";
import { StagePreview } from "./StagePreview.tsx";
import { useRiskAcceptance } from "./useRiskAcceptance.ts";

type SourceTab = "crx" | "folder";

const TABS: TabItem<SourceTab>[] = [
  { id: "crx", label: ".crx file" },
  { id: "folder", label: "Folder" },
];

export interface AddExtensionDialogProps {
  library: ExtensionSummary[];
  engineVersion: string | null;
  // Set in replace mode: the entry that takes the new package.
  replace?: ExtensionSummary | null;
  onClose(): void;
  onAdded(summary: ExtensionSummary): void;
  // The duplicate refusal of a store entry leads to its update check (R3).
  onCheckUpdate(entry: ExtensionSummary): void;
}

export function AddExtensionDialog(props: AddExtensionDialogProps) {
  const { replace = null } = props;
  const client = useCoreClient();
  const [tab, setTab] = useState<SourceTab>(replace?.source === "folder" ? "folder" : "crx");
  const [file, setFile] = useState<File | null>(null);
  const [folderPath, setFolderPath] = useState("");
  const [staged, setStaged] = useState<StagedExtension | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const acceptance = useRiskAcceptance(staged);

  const ready = tab === "crx" ? file !== null : folderPath.trim().length > 0;
  const existing = duplicateOf(staged, props.library);

  async function dropStage(): Promise<void> {
    if (staged === null) return;
    const stageId = staged.stageId;
    setStaged(null);
    try {
      await client.cancelStagedExtension(stageId);
    } catch (caught) {
      setError(`Could not cancel the staged package: ${message(caught)} The core removes it within 1 hour.`);
    }
  }

  function edit(apply: () => void) {
    apply();
    setError(null);
    void dropStage();
  }

  async function preview(target: ExtensionSummary | null = replace) {
    setBusy(true);
    setError(null);
    await dropStage();
    try {
      setStaged(await stage(target));
    } catch (caught) {
      setError(message(caught));
    } finally {
      setBusy(false);
    }
  }

  function stage(target: ExtensionSummary | null): Promise<StagedExtension> {
    if (target) {
      return client.replaceExtension(target.id, tab === "crx" && file ? { file } : { path: folderPath.trim() });
    }
    if (tab === "crx" && file) return client.stageExtensionFromCrx(file);
    return client.stageExtensionFromFolder(folderPath.trim());
  }

  async function commit() {
    if (staged === null) return;
    setBusy(true);
    setError(null);
    try {
      const { acceptRisks } = acceptance;
      const summary =
        acceptRisks.length > 0
          ? await client.commitStagedExtension(staged.stageId, { acceptRisks })
          : await client.commitStagedExtension(staged.stageId);
      props.onAdded(summary);
    } catch (caught) {
      setError(message(caught));
      setBusy(false);
    }
  }

  async function close() {
    await dropStage();
    props.onClose();
  }

  async function checkUpdate(entry: ExtensionSummary) {
    await dropStage();
    props.onCheckUpdate(entry);
  }

  const canCommit = staged !== null && staged.refusal === null && acceptance.cleared && !busy;
  const title = replace ? `Replace ${replace.name}` : "Add from file";

  return (
    <Dialog
      title={title}
      onClose={() => void close()}
      footer={
        <>
          <Button onClick={() => void close()}>Cancel</Button>
          {staged ? (
            <Button variant="primary" disabled={!canCommit} onClick={() => void commit()}>
              {replace || staged.replacesId ? "Replace" : "Add to library"}
            </Button>
          ) : (
            <Button variant="primary" disabled={!ready || busy} onClick={() => void preview()}>
              {busy ? "Checking" : "Preview"}
            </Button>
          )}
        </>
      }
    >
      <Tabs label="Source" tabs={TABS} value={tab} onChange={(next) => edit(() => setTab(next))} />

      {tab === "crx" ? (
        <Field label="File">
          <input
            type="file"
            accept=".crx"
            onChange={(event) => {
              const next = event.target.files?.[0] ?? null;
              edit(() => setFile(next));
            }}
          />
        </Field>
      ) : null}
      {tab === "folder" ? (
        <Field label="Folder path" hint="An absolute path on this computer, with manifest.json at its top.">
          <input
            value={folderPath}
            placeholder="/home/user/extensions/my-extension"
            onChange={(event) => {
              const next = event.target.value;
              edit(() => setFolderPath(next));
            }}
          />
        </Field>
      ) : null}

      {error ? <Banner tone="danger">{error}</Banner> : null}
      {staged ? (
        <StagePreview staged={staged} engineVersion={props.engineVersion} acceptance={acceptance}>
          {existing ? (
            <DuplicateActions
              existing={existing}
              canReplace={existing.source !== "store"}
              busy={busy}
              onCheckUpdate={() => void checkUpdate(existing)}
              onReplace={() => void preview(existing)}
            />
          ) : null}
        </StagePreview>
      ) : null}
    </Dialog>
  );
}

function DuplicateActions(props: {
  existing: ExtensionSummary;
  canReplace: boolean;
  busy: boolean;
  onCheckUpdate(): void;
  onReplace(): void;
}) {
  return (
    <div className="actions">
      {props.existing.source === "store" ? (
        <Button size="sm" disabled={props.busy} onClick={props.onCheckUpdate}>
          Check {props.existing.name} for an update
        </Button>
      ) : null}
      {props.canReplace ? (
        <Button size="sm" disabled={props.busy} onClick={props.onReplace}>
          Replace {props.existing.name} with this package
        </Button>
      ) : null}
    </div>
  );
}

function duplicateOf(staged: StagedExtension | null, library: ExtensionSummary[]): ExtensionSummary | null {
  if (staged?.refusal?.code !== "already_in_library" || staged.id === null) return null;
  return library.find((entry) => entry.id === staged.id) ?? null;
}

function message(caught: unknown): string {
  return caught instanceof Error ? caught.message : String(caught);
}
