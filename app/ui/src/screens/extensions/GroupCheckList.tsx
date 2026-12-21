// One checkbox row per group, for the assign dialog and the install dialog (extensions spec 2.5;
// marketplace spec 2.6). The caller gives the text at the end of each row.

import type { GroupRecord } from "../../api/types.ts";

export interface AllProfilesRow {
  checked: boolean;
  onToggle(): void;
  note: string;
}

export interface GroupCheckListProps {
  groups: GroupRecord[];
  checked: ReadonlySet<string>;
  onToggle(groupId: string): void;
  note(group: GroupRecord): string;
  // The first row. While it is checked, the group boxes are disabled and keep their checks.
  allProfiles?: AllProfilesRow;
}

export function GroupCheckList({ groups, checked, onToggle, note, allProfiles }: GroupCheckListProps) {
  const groupsDisabled = allProfiles?.checked === true;
  return (
    <div className="ext-check-list">
      {allProfiles ? (
        <label className="ext-check-row ext-check-all">
          <input type="checkbox" checked={allProfiles.checked} onChange={allProfiles.onToggle} />
          <span className="ext-check-label">All profiles</span>
          <span className="ext-sub">{allProfiles.note}</span>
        </label>
      ) : null}
      {groups.map((group) => (
        <label key={group.id} className="ext-check-row">
          <input
            type="checkbox"
            checked={checked.has(group.id)}
            disabled={groupsDisabled}
            onChange={() => onToggle(group.id)}
          />
          <span className="ext-check-label">{group.name}</span>
          <span className="ext-sub">{note(group)}</span>
        </label>
      ))}
    </div>
  );
}

export function toggled(current: ReadonlySet<string>, groupId: string): Set<string> {
  const next = new Set(current);
  if (next.has(groupId)) next.delete(groupId);
  else next.add(groupId);
  return next;
}
