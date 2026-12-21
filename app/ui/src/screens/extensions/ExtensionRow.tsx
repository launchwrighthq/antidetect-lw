// One library row (extensions spec 2.13): the icon, the name and mono id, the source chip, the
// version with its update chip, the usage, Assign and the row menu.

import { useEffect, useRef, useState } from "react";
import type { ExtensionSource, ExtensionSummary } from "../../api/types.ts";
import { useCoreClient } from "../../app/CoreClientContext.tsx";
import { Button } from "../../ui/Button.tsx";
import { Icon } from "../../ui/icons.tsx";
import { Chip } from "../../ui/layout.tsx";
import { ExtensionIcon } from "./ExtensionIcon.tsx";

export const SOURCE_LABELS: Record<ExtensionSource, string> = {
  store: "Web Store",
  crx: ".crx file",
  folder: "Folder",
};

export function usageText(entry: ExtensionSummary): string {
  const { allProfiles, groups, profiles } = entry.usage;
  const parts: string[] = allProfiles ? ["All profiles"] : [];
  if (profiles.length > 0) parts.push(`${profiles.length} ${profiles.length === 1 ? "profile" : "profiles"}`);
  if (groups.length > 0) {
    const names = groups.map((group) => group.name).join(", ");
    parts.push(`${groups.length === 1 ? "group" : "groups"} ${names}`);
  }
  return parts.length > 0 ? parts.join(", ") : "Not used";
}

export interface ExtensionRowProps {
  entry: ExtensionSummary;
  busy: boolean;
  onAssign(entry: ExtensionSummary): void;
  onCheckUpdate(entry: ExtensionSummary): void;
  onApplyUpdate(entry: ExtensionSummary): void;
  onReview(entry: ExtensionSummary): void;
  onRollback(entry: ExtensionSummary): void;
  onReplace(entry: ExtensionSummary): void;
  onRemove(entry: ExtensionSummary): void;
  // null when the extension has no managed schema (extension-settings spec 2.9).
  onSettings: ((entry: ExtensionSummary) => void) | null;
}

// The id of a row element, so a pasted link of a library extension scrolls to it (marketplace 2.6).
export function extensionRowId(extensionId: string): string {
  return `ext-row-${extensionId}`;
}

export function ExtensionRow(props: ExtensionRowProps) {
  const { entry } = props;
  const client = useCoreClient();
  return (
    <div className="ext-row" role="row" aria-label={entry.name} id={extensionRowId(entry.id)}>
      <div className="ext-cell ext-name-cell" role="cell">
        <ExtensionIcon name={entry.name} src={entry.iconUrl !== null ? client.extensionIconUrl(entry.id) : null} />
        <span className="ext-name-text">
          <span className="ext-name">{entry.name}</span>
          <span className="ext-id mono">{entry.id}</span>
        </span>
      </div>
      <div className="ext-cell" role="cell">
        <Chip>{SOURCE_LABELS[entry.source]}</Chip>
      </div>
      <div className="ext-cell ext-version" role="cell">
        <span>{entry.version}</span>
        <UpdateChip {...props} />
      </div>
      <div className="ext-cell ext-usage" role="cell">
        <span>{usageText(entry)}</span>
        {entry.runningProfiles > 0 ? (
          <span className="ext-sub">{entry.runningProfiles} running, they get changes at the next launch</span>
        ) : null}
      </div>
      <div className="ext-cell ext-actions" role="cell">
        <Button size="sm" onClick={() => props.onAssign(entry)}>
          Assign
        </Button>
        <RowMenu {...props} />
      </div>
    </div>
  );
}

function UpdateChip({ entry, busy, onApplyUpdate, onReview }: ExtensionRowProps) {
  if (entry.updateState === "update" && entry.availableVersion) {
    return (
      <button
        type="button"
        className="ext-chip-button"
        disabled={busy}
        aria-label={`Update ${entry.name} to ${entry.availableVersion}`}
        onClick={() => onApplyUpdate(entry)}
      >
        <Chip tone="ok">Update {entry.availableVersion}</Chip>
      </button>
    );
  }
  if (entry.updateState === "needs_review") {
    return (
      <button
        type="button"
        className="ext-chip-button"
        disabled={busy}
        aria-label={`Review the update of ${entry.name}`}
        onClick={() => onReview(entry)}
      >
        <Chip tone="warn">Needs review</Chip>
      </button>
    );
  }
  return null;
}

function RowMenu(props: ExtensionRowProps) {
  const { entry, onSettings } = props;
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onDown(event: MouseEvent) {
      if (!anchor.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  function pick(action: (entry: ExtensionSummary) => void) {
    setOpen(false);
    action(entry);
  }

  return (
    <div className="menu-anchor" ref={anchor}>
      <Button
        variant="quiet"
        size="sm"
        icon
        aria-label={`Actions for ${entry.name}`}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <Icon name="more" />
      </Button>
      {open ? (
        <div className="menu" role="menu">
          {onSettings ? <MenuItem label="Settings" onClick={() => pick(onSettings)} /> : null}
          {entry.source === "store" ? (
            <MenuItem label="Check for update" onClick={() => pick(props.onCheckUpdate)} />
          ) : null}
          {entry.updateState === "update" && entry.availableVersion ? (
            <MenuItem label={`Update to ${entry.availableVersion}`} onClick={() => pick(props.onApplyUpdate)} />
          ) : null}
          {entry.updateState === "needs_review" ? (
            <MenuItem label="Review update" onClick={() => pick(props.onReview)} />
          ) : null}
          {entry.previousVersion ? (
            <MenuItem label={`Roll back to ${entry.previousVersion}`} onClick={() => pick(props.onRollback)} />
          ) : null}
          {entry.source !== "store" ? <MenuItem label="Replace" onClick={() => pick(props.onReplace)} /> : null}
          <MenuItem label="Remove" danger onClick={() => pick(props.onRemove)} />
        </div>
      ) : null}
    </div>
  );
}

export function MenuItem({ label, danger, disabled, onClick }: {
  label: string;
  danger?: boolean;
  disabled?: boolean;
  onClick(): void;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      className={danger ? "menu-item menu-item-danger" : "menu-item"}
      disabled={disabled}
      onClick={onClick}
    >
      {label}
    </button>
  );
}
