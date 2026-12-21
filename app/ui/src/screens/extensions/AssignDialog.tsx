// The assign dialog: an All profiles row, then one checkbox row per group. Every profile that a
// checked row covers gets the extension at its next launch. A profile still sets On or Off in its editor.

import { useState } from "react";
import type { ExtensionSummary, GroupRecord, ProfileSummary } from "../../api/types.ts";
import { useCoreClient } from "../../app/CoreClientContext.tsx";
import { useAsync } from "../../app/useAsync.ts";
import { Button } from "../../ui/Button.tsx";
import { Dialog } from "../../ui/Dialog.tsx";
import { Banner } from "../../ui/layout.tsx";
import { GroupCheckList, toggled } from "./GroupCheckList.tsx";

export interface AssignDialogProps {
  entry: ExtensionSummary;
  onClose(): void;
  onSaved(summary: ExtensionSummary): void;
}

interface AssignData {
  groups: GroupRecord[];
  profiles: ProfileSummary[];
}

export function AssignDialog({ entry, onClose, onSaved }: AssignDialogProps) {
  const client = useCoreClient();
  const { state } = useAsync<AssignData>(async () => {
    const [groups, profiles] = await Promise.all([client.listGroups(), client.listProfiles()]);
    return { groups, profiles };
  }, [client]);
  const [checked, setChecked] = useState<Set<string>>(() => new Set(entry.usage.groups.map((group) => group.id)));
  const [allProfiles, setAllProfiles] = useState(entry.usage.allProfiles);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setSaving(true);
    setError(null);
    try {
      onSaved(await client.setExtensionGroups(entry.id, [...checked].sort(), allProfiles));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
      setSaving(false);
    }
  }

  return (
    <Dialog
      title={`Assign ${entry.name}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={saving || state.status !== "ready"} onClick={() => void save()}>
            {saving ? "Saving" : "Save"}
          </Button>
        </>
      }
    >
      <p className="ext-dialog-lead">Every profile that a checked row covers gets it at its next launch.</p>
      {state.status === "loading" ? <p className="ext-dialog-lead">Loading groups</p> : null}
      {state.status === "error" ? <Banner tone="danger">{state.error.message}</Banner> : null}
      {state.status === "ready" ? (
        <>
          <GroupCheckList
            groups={state.data.groups}
            checked={checked}
            onToggle={(groupId) => setChecked((current) => toggled(current, groupId))}
            note={(group) => profileCountText(state.data.profiles.filter((profile) => profile.groupId === group.id))}
            allProfiles={{
              checked: allProfiles,
              onToggle: () => setAllProfiles((current) => !current),
              note: `${profileCountText(state.data.profiles)}, with or without a group`,
            }}
          />
          {state.data.groups.length === 0 ? (
            <p className="ext-dialog-lead">No group exists yet. Create one in the Profiles rail.</p>
          ) : null}
          {allProfiles ? (
            <p className="ext-dialog-lead">All profiles covers every group. The group choice comes back when it is off.</p>
          ) : null}
        </>
      ) : null}
      {error ? <Banner tone="danger">{error}</Banner> : null}
      <p className="ext-footnote">A profile can still turn it on or off in its editor.</p>
    </Dialog>
  );
}

function profileCountText(profiles: ProfileSummary[]): string {
  const count = profiles.length;
  return `${count} ${count === 1 ? "profile" : "profiles"}`;
}
