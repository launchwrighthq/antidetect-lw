// The install dialog of a store extension (marketplace spec 2.6, D5). It opens with the download
// in progress, then shows the package preview, an All profiles box and one checkbox per group.
// Install commits the package with that reach in one call. No checked box means library only.

import { useEffect, useState } from "react";
import type {
  CommitStageOptions,
  ExtensionSummary,
  GroupRecord,
  ProfileSummary,
  StagedExtension,
} from "../../api/types.ts";
import { useCoreClient } from "../../app/CoreClientContext.tsx";
import { useAsync, type AsyncState } from "../../app/useAsync.ts";
import { Button } from "../../ui/Button.tsx";
import { Dialog } from "../../ui/Dialog.tsx";
import { Banner } from "../../ui/layout.tsx";
import { ExtensionIcon } from "./ExtensionIcon.tsx";
import { GroupCheckList, toggled } from "./GroupCheckList.tsx";
import { StagePreview } from "./StagePreview.tsx";
import { useRiskAcceptance } from "./useRiskAcceptance.ts";

// name is null for a pasted link or id, which carries no listing.
export interface InstallTarget {
  id: string;
  name: string | null;
}

export interface InstallDialogProps {
  target: InstallTarget;
  engineVersion: string | null;
  onClose(): void;
  onInstalled(summary: ExtensionSummary): void;
  // A failure after the dialog closed, such as the cancel of a download that ended late.
  onError(text: string): void;
}

type Stage =
  | { status: "staging" }
  | { status: "failed"; message: string }
  | { status: "staged"; staged: StagedExtension };

interface GroupData {
  groups: GroupRecord[];
  profiles: ProfileSummary[];
}

export function InstallDialog({ target, engineVersion, onClose, onInstalled, onError }: InstallDialogProps) {
  const client = useCoreClient();
  const [stage, setStage] = useState<Stage>({ status: "staging" });
  const [attempt, setAttempt] = useState(0);
  // null until the user changes a box: the default group is checked (Q1).
  const [picked, setPicked] = useState<Set<string> | null>(null);
  const [allProfiles, setAllProfiles] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { state: groupState } = useAsync<GroupData>(async () => {
    const [groups, profiles] = await Promise.all([client.listGroups(), client.listProfiles()]);
    return { groups, profiles };
  }, [client]);

  useEffect(() => {
    let active = true;
    setStage({ status: "staging" });
    client.stageExtensionFromStore(target.id).then(
      (staged) => {
        if (active) {
          setStage({ status: "staged", staged });
          return;
        }
        // The dialog closed during the download, so no one else cancels this package.
        client
          .cancelStagedExtension(staged.stageId)
          .catch((caught: unknown) => onError(`Could not cancel the staged package: ${message(caught)}`));
      },
      (caught: unknown) => {
        if (active) setStage({ status: "failed", message: message(caught) });
      },
    );
    return () => {
      active = false;
    };
    // onError reports to the screen and is not a reason to download again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, target.id, attempt]);

  const staged = stage.status === "staged" ? stage.staged : null;
  const acceptance = useRiskAcceptance(staged);
  const checked = picked ?? defaultGroupIds(groupState);

  async function close() {
    if (staged !== null) {
      try {
        await client.cancelStagedExtension(staged.stageId);
      } catch (caught) {
        onError(`Could not cancel the staged package: ${message(caught)} The core removes it within 1 hour.`);
      }
    }
    onClose();
  }

  async function install() {
    if (staged === null) return;
    setBusy(true);
    setError(null);
    try {
      const { acceptRisks } = acceptance;
      const options: CommitStageOptions = { groupIds: [...checked].sort() };
      if (allProfiles) options.allProfiles = true;
      if (acceptRisks.length > 0) options.acceptRisks = acceptRisks;
      onInstalled(await client.commitStagedExtension(staged.stageId, options));
    } catch (caught) {
      setError(message(caught));
      setBusy(false);
    }
  }

  const canInstall =
    staged !== null && staged.refusal === null && acceptance.cleared && groupState.status === "ready" && !busy;

  return (
    <Dialog
      title="Install extension"
      onClose={() => void close()}
      footer={
        <>
          <Button onClick={() => void close()}>Cancel</Button>
          {stage.status === "failed" ? (
            <Button variant="primary" onClick={() => setAttempt((value) => value + 1)}>
              Try again
            </Button>
          ) : (
            <Button variant="primary" disabled={!canInstall} onClick={() => void install()}>
              {busy ? "Installing" : "Install"}
            </Button>
          )}
        </>
      }
    >
      {stage.status === "staging" ? (
        <div className="ext-preview-head" role="status">
          <ExtensionIcon name={target.name ?? ""} src={client.storeIconUrl(target.id)} />
          <span className="ext-name-text">
            <span className="ext-name">{target.name ?? target.id}</span>
            <span className="ext-sub">Downloading from the Chrome Web Store</span>
          </span>
        </div>
      ) : null}
      {stage.status === "failed" ? <Banner tone="danger">{stage.message}</Banner> : null}
      {staged ? <StagePreview staged={staged} engineVersion={engineVersion} acceptance={acceptance} /> : null}
      {staged && staged.refusal === null ? (
        <InstallGroups
          state={groupState}
          checked={checked}
          onToggle={(groupId) => setPicked(toggled(checked, groupId))}
          allProfiles={allProfiles}
          onToggleAll={() => setAllProfiles((current) => !current)}
        />
      ) : null}
      {error ? <Banner tone="danger">{error}</Banner> : null}
    </Dialog>
  );
}

function InstallGroups({ state, checked, onToggle, allProfiles, onToggleAll }: {
  state: AsyncState<GroupData>;
  checked: ReadonlySet<string>;
  onToggle(groupId: string): void;
  allProfiles: boolean;
  onToggleAll(): void;
}) {
  return (
    <div className="ext-install-groups" role="group" aria-label="Install in">
      <h3 className="ext-install-head">Install in</h3>
      {state.status === "loading" ? <p className="ext-dialog-lead">Loading groups</p> : null}
      {state.status === "error" ? <Banner tone="danger">{state.error.message}</Banner> : null}
      {state.status === "ready" ? (
        <GroupCheckList
          groups={state.data.groups}
          checked={checked}
          onToggle={onToggle}
          note={(group) => runningText(state.data.profiles.filter((profile) => profile.groupId === group.id))}
          allProfiles={{ checked: allProfiles, onToggle: onToggleAll, note: runningText(state.data.profiles) }}
        />
      ) : null}
      {state.status === "ready" ? (
        <p className="ext-footnote">{groupFootnote(state.data.groups, checked, allProfiles)}</p>
      ) : null}
    </div>
  );
}

function groupFootnote(groups: GroupRecord[], checked: ReadonlySet<string>, allProfiles: boolean): string {
  if (allProfiles) return "Every profile gets it. Running profiles load it at once.";
  if (groups.length === 0) return "Check All profiles, or the extension goes to the library only.";
  if (checked.size === 0) return "Library only. No profile gets it until a group or a profile turns it on.";
  return "Running profiles of a checked group load it at once.";
}

function defaultGroupIds(state: AsyncState<GroupData>): Set<string> {
  if (state.status !== "ready") return new Set();
  return new Set(state.data.groups.filter((group) => group.isDefault).map((group) => group.id));
}

// A profile with a session has a display (ProfileSummary.display).
function runningText(profiles: ProfileSummary[]): string {
  const count = profiles.filter((profile) => profile.display !== null).length;
  if (count === 0) return "No running profile";
  return `${count} running ${count === 1 ? "profile" : "profiles"}`;
}

function message(caught: unknown): string {
  return caught instanceof Error ? caught.message : String(caught);
}
