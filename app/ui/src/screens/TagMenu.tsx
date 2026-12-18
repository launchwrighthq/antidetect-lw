// The Tags menu of the selection bar (bulk-actions spec 2.8, D16). Each tag row adds the tag to
// the selected profiles or removes it from them; "New tag" adds a tag by a new name. The batch
// action `tags` takes names and creates an unknown name once.

import { useState } from "react";
import type { ProfileSummary, TagRef } from "../api/types.ts";
import { Button } from "../ui/Button.tsx";
import { ActionMenu } from "./SelectionBar.tsx";
import { MenuItem } from "./ProfileTile.tsx";

export interface TagChange {
  add: string[];
  remove: string[];
}

export interface TagMenuProps {
  tags: readonly TagRef[];
  selected: readonly ProfileSummary[];
  onChange(change: TagChange): void;
}

// How many of the selected profiles hold the tag.
function holders(selected: readonly ProfileSummary[], tagId: string): number {
  return selected.filter((profile) => profile.tags.some((tag) => tag.id === tagId)).length;
}

export function TagMenu({ tags, selected, onChange }: TagMenuProps) {
  return (
    <ActionMenu
      label="Tags"
      items={[]}
      footer={(close) => <TagMenuList tags={tags} selected={selected} onChange={onChange} onDone={close} />}
    />
  );
}

export interface TagMenuListProps extends TagMenuProps {
  // Closes the menu that holds the list.
  onDone(): void;
}

// The rows of the Tags menu. More draws them too when Tags leaves the bar (home-layout M3).
export function TagMenuList({ tags, selected, onChange, onDone }: TagMenuListProps) {
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");

  function change(next: TagChange) {
    onDone();
    onChange(next);
  }

  function submit() {
    const tagName = name.trim();
    if (tagName.length === 0) return;
    setName("");
    setNaming(false);
    change({ add: [tagName], remove: [] });
  }

  return (
    <>
      {tags.map((tag) => {
        const held = holders(selected, tag.id);
        return (
          <div key={tag.id} className="menu-tag-row" role="group" aria-label={tag.name}>
            <span className="menu-tag-name">
              <span className="menu-tag-dot" style={{ background: tag.color }} aria-hidden="true" />
              {tag.name}
            </span>
            <Button
              size="sm"
              variant="quiet"
              role="menuitem"
              aria-label={`Add ${tag.name}`}
              disabled={held === selected.length}
              onClick={() => change({ add: [tag.name], remove: [] })}
            >
              Add
            </Button>
            <Button
              size="sm"
              variant="quiet"
              role="menuitem"
              aria-label={`Remove ${tag.name}`}
              disabled={held === 0}
              onClick={() => change({ add: [], remove: [tag.name] })}
            >
              Remove
            </Button>
          </div>
        );
      })}
      {naming ? (
        <div className="menu-confirm">
          <input
            aria-label="New tag name"
            value={name}
            autoFocus
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => event.key === "Enter" && submit()}
          />
          <Button size="sm" variant="primary" onClick={submit}>
            Add tag
          </Button>
        </div>
      ) : (
        <MenuItem label="New tag" onClick={() => setNaming(true)} />
      )}
    </>
  );
}
