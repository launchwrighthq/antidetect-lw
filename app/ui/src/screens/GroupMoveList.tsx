// The items of a Move to group menu (home-layout spec 2.4, G1 to G3): Remove from group, the
// groups, and New group with a name field. The selection bar and the profile menu draw it
// inside their own `.menu` box, so the caller owns the open state and the close.

import { useState } from "react";
import type { GroupRecord, ProfileSummary } from "../api/types.ts";
import { Button } from "../ui/Button.tsx";
import { Icon } from "../ui/icons.tsx";
import { MenuItem } from "./ProfileTile.tsx";

// The params of a `move` batch (app/core/src/batchActions.ts).
export type MoveTarget = { groupId: string | null } | { groupName: string };

// The moves that undo a move (G4): one batch per earlier group, null included.
export type MoveUndo = Array<{ groupId: string | null; profileIds: string[] }>;

// Read the groups before the move starts: the list poll changes them after it.
export function moveUndoPlan(profiles: readonly ProfileSummary[]): MoveUndo {
  const byGroup = new Map<string | null, string[]>();
  for (const profile of profiles) {
    const ids = byGroup.get(profile.groupId) ?? [];
    ids.push(profile.id);
    byGroup.set(profile.groupId, ids);
  }
  return [...byGroup].map(([groupId, profileIds]) => ({ groupId, profileIds }));
}

export interface GroupMoveListProps {
  groups: readonly GroupRecord[];
  // The group that the list shows, or null outside a group view (G2).
  currentGroupId: string | null;
  // True when at least one profile of the move has a group (G1).
  showRemove: boolean;
  onMove(target: MoveTarget): void;
  // Closes the menu that holds the list.
  onDone(): void;
}

export function GroupMoveList({ groups, currentGroupId, showRemove, onMove, onDone }: GroupMoveListProps) {
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");

  function move(target: MoveTarget) {
    onDone();
    onMove(target);
  }

  function submit() {
    const groupName = name.trim();
    if (groupName.length === 0) return;
    setName("");
    setNaming(false);
    move({ groupName });
  }

  return (
    <>
      {showRemove ? (
        <>
          <MenuItem label="Remove from group" onClick={() => move({ groupId: null })} />
          <hr className="menu-line" />
        </>
      ) : null}
      {groups.map((group) =>
        group.id === currentGroupId ? (
          <button key={group.id} type="button" role="menuitem" className="menu-item menu-item-current" disabled>
            <Icon name="check" size={14} />
            <span className="menu-item-label">{group.name}</span>
            <span className="menu-item-note">current</span>
          </button>
        ) : (
          <MenuItem key={group.id} label={group.name} onClick={() => move({ groupId: group.id })} />
        ),
      )}
      {groups.length > 0 ? <hr className="menu-line" /> : null}
      {naming ? (
        <div className="menu-confirm">
          <input
            aria-label="New group name"
            value={name}
            autoFocus
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => event.key === "Enter" && submit()}
          />
          <Button size="sm" variant="primary" onClick={submit}>
            Move
          </Button>
        </div>
      ) : (
        <MenuItem label="New group" onClick={() => setNaming(true)} />
      )}
    </>
  );
}
