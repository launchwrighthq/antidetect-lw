// Remove from library (extensions spec 2.10, R13). The dialog lists the groups and profiles that
// use the entry. The box "Also remove its data in every profile" marks each profile for purge.

import { useState } from "react";
import type { ExtensionSummary, ExtensionUsageRef } from "../../api/types.ts";
import { useCoreClient } from "../../app/CoreClientContext.tsx";
import { Button } from "../../ui/Button.tsx";
import { Dialog } from "../../ui/Dialog.tsx";
import { Banner } from "../../ui/layout.tsx";

export interface RemoveExtensionDialogProps {
  entry: ExtensionSummary;
  onClose(): void;
  onRemoved(removeData: boolean): void;
}

export function RemoveExtensionDialog({ entry, onClose, onRemoved }: RemoveExtensionDialogProps) {
  const client = useCoreClient();
  const [removeData, setRemoveData] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { groups, profiles } = entry.usage;

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      await client.removeExtension(entry.id, removeData);
      onRemoved(removeData);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
      setBusy(false);
    }
  }

  return (
    <Dialog
      title={`Remove ${entry.name}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="danger" disabled={busy} onClick={() => void remove()}>
            {busy ? "Removing" : "Remove"}
          </Button>
        </>
      }
    >
      {groups.length === 0 && profiles.length === 0 ? (
        <p className="ext-dialog-lead">No group or profile uses it.</p>
      ) : (
        <>
          <UsageList title="Groups" items={groups} />
          <UsageList title="Profiles" items={profiles} />
        </>
      )}
      <label className="ext-check-row">
        <input type="checkbox" checked={removeData} onChange={(event) => setRemoveData(event.target.checked)} />
        <span className="ext-check-label">Also remove its data in every profile</span>
      </label>
      <p className="ext-footnote">
        {removeData
          ? "Each profile clears the data at its next launch. A wallet vault in it is gone for good."
          : "The data stays in each profile. Adding the extension again brings it back."}
      </p>
      {entry.runningProfiles > 0 ? (
        <p className="ext-footnote">Running profiles keep the extension until they stop.</p>
      ) : null}
      {error ? <Banner tone="danger">{error}</Banner> : null}
    </Dialog>
  );
}

function UsageList({ title, items }: { title: string; items: ExtensionUsageRef[] }) {
  if (items.length === 0) return null;
  return (
    <div className="ext-usage-list" aria-label={title}>
      <span className="field-label">{title}</span>
      <ul>
        {items.map((item) => (
          <li key={item.id}>{item.name}</li>
        ))}
      </ul>
    </div>
  );
}
