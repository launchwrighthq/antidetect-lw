// One checkbox row per group, for the assign dialog and the install dialog (extensions spec 2.5;
// marketplace spec 2.6). The caller gives the text at the end of each row.

import type { GroupRecord } from "../../api/types.ts";

export interface GroupCheckListProps {
  groups: GroupRecord[];
  checked: ReadonlySet<string>;
  onToggle(groupId: string): void;
  note(group: GroupRecord): string;
}

export function GroupCheckList({ groups, checked, onToggle, note }: GroupCheckListProps) {
  return (
    <div className="ext-check-list">
      {groups.map((group) => (
        <label key={group.id} className="ext-check-row">
          <input type="checkbox" checked={checked.has(group.id)} onChange={() => onToggle(group.id)} />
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
