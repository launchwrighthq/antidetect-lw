// The profile filters of the sidebar (organisation spec 2.6, A3). All, Running and Trash sit
// under Profiles. Groups and Tags follow as sections of their own: the Groups head holds the
// small New group button, and each group row holds the edit button and the default star. A filter
// clicked on another section opens the profile list with that filter. A right click on a group
// opens a menu with Rename group and Delete group, which asks first (organisation spec A2,
// group-rename spec 2.3).

import { useEffect, useRef, useState } from "react";
import type { GroupRecord } from "../api/types.ts";
import { Button } from "../ui/Button.tsx";
import { ConfirmDialog } from "../ui/ConfirmDialog.tsx";
import { ContextMenu, type MenuPoint } from "../ui/ContextMenu.tsx";
import { Icon } from "../ui/icons.tsx";
import { Count, Dot } from "../ui/layout.tsx";
import { GroupNameField } from "./GroupNameField.tsx";
import { tagListView, useTagsExpanded } from "./sidebarTags.ts";
import { toggleValue, type HomeQuery } from "../screens/profileFilter.ts";
import type { HomeView, ProfileLookups } from "./useProfilesNav.ts";

export interface ProfileFiltersProps {
  query: HomeQuery;
  lookups: ProfileLookups | null;
  // The view of the home, or null while another section shows: then no filter is active.
  homeView: HomeView | null;
  // The home shows a fixed set of profiles or the editor, so no filter is the active one.
  pinned: boolean;
  onFilter(query: HomeQuery): void;
  onTrash(): void;
  onCreateGroup(name: string): void;
  onSetDefault(id: string, isDefault: boolean): void;
  onRenameGroup(id: string, name: string): Promise<void>;
  onDeleteGroup(id: string): void;
}

export function ProfileFilters(props: ProfileFiltersProps) {
  const { query, lookups, homeView, pinned, onFilter } = props;
  const onList = homeView === "profiles" && !pinned;
  const facets = lookups?.facets;
  const groupCount = new Map(facets?.groups.map((row) => [row.id, row.count]));
  const tagCount = new Map(facets?.tags.map((row) => [row.id, row.count]));
  const groups = [...(lookups?.groups ?? [])].sort((a, b) =>
    a.name.localeCompare(b.name),
  );
  const tags = lookups?.tags ?? [];
  const [groupMenu, setGroupMenu] = useState<{
    group: GroupRecord;
    at: MenuPoint;
  } | null>(null);
  const [deleting, setDeleting] = useState<GroupRecord | null>(null);
  const [adding, setAdding] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);

  const [tagsExpanded, setTagsExpanded] = useTagsExpanded();
  const tagList = tagListView(tags, query.tags, tagsExpanded);
  const tagToggle = useRef<HTMLButtonElement | null>(null);
  // Show fewer moves the button up: the page scrolls to keep it in view.
  const keepToggleInView = useRef(false);
  useEffect(() => {
    if (!keepToggleInView.current) return;
    keepToggleInView.current = false;
    tagToggle.current?.scrollIntoView?.({ block: "nearest" });
  }, [tagsExpanded]);

  // On another section a tag click adds the tag; it never removes one the user cannot see.
  function tagQuery(id: string): HomeQuery {
    const tagged = query.tags.includes(id);
    return {
      ...query,
      tags: tagged && !onList ? query.tags : toggleValue(query.tags, id),
    };
  }

  function tagItem(tag: (typeof tags)[number]) {
    return (
      <SideItem
        key={tag.id}
        label={tag.name}
        dot={tag.color}
        count={tagCount.get(tag.id) ?? tag.count}
        active={onList && query.tags.includes(tag.id)}
        onClick={() => onFilter(tagQuery(tag.id))}
      />
    );
  }

  return (
    <div className="side-nav" role="group" aria-label="Profile filters">
      <div className="side-filters">
        <SideItem
          label="All"
          count={facets?.all}
          active={onList && !query.running && query.groupId === null}
          onClick={() => onFilter({ ...query, running: false, groupId: null })}
        />
        <SideItem
          label="Running"
          count={facets?.running}
          live
          active={onList && query.running}
          onClick={() => onFilter({ ...query, running: true, groupId: null })}
        />
        <SideItem
          label="Trash"
          icon
          count={facets?.trash}
          active={homeView === "trash" && !pinned}
          onClick={props.onTrash}
        />
      </div>
      <div className="side-section" role="group" aria-labelledby="side-groups">
        <div className="side-head">
          <Icon name="folder" />
          <h2 className="side-heading" id="side-groups">
            Groups
          </h2>
          <Button
            size="sm"
            variant="quiet"
            icon
            aria-label="New group"
            title="New group"
            aria-expanded={adding}
            onClick={() => setAdding(true)}
          >
            <Icon name="plus" />
          </Button>
        </div>
        <div className="side-filters">
          {adding ? (
            <GroupNameField
              label="New group name"
              initial=""
              submitLabel="Add"
              onSubmit={props.onCreateGroup}
              onClose={() => setAdding(false)}
            />
          ) : null}
          {groups.map((group) =>
            renaming === group.id ? (
              <GroupNameField
                key={group.id}
                label={`New name for ${group.name}`}
                initial={group.name}
                submitLabel="Save"
                onSubmit={(name) => props.onRenameGroup(group.id, name)}
                onClose={() => setRenaming(null)}
              />
            ) : (
              <div
                key={group.id}
                className="side-group-row"
                onContextMenu={(event) => {
                  event.preventDefault();
                  setGroupMenu({
                    group,
                    at: { x: event.clientX, y: event.clientY },
                  });
                }}
              >
                <SideItem
                  label={group.name}
                  count={groupCount.get(group.id) ?? 0}
                  active={onList && query.groupId === group.id}
                  isDefault={group.isDefault}
                  onClick={() =>
                    onFilter({ ...query, groupId: group.id, running: false })
                  }
                />
                <div className="side-actions">
                  <Button
                    size="sm"
                    variant="quiet"
                    icon
                    aria-label={`Rename group ${group.name}`}
                    title="Rename group"
                    onClick={() => setRenaming(group.id)}
                  >
                    <Icon name="pencil" />
                  </Button>
                  <Button
                    size="sm"
                    variant="quiet"
                    icon
                    className={group.isDefault ? "is-default" : undefined}
                    aria-pressed={group.isDefault}
                    aria-label={
                      group.isDefault
                        ? `Clear ${group.name} as the default group`
                        : `Make ${group.name} the default group for new profiles`
                    }
                    title={
                      group.isDefault
                        ? "Default group for new profiles"
                        : "Make default"
                    }
                    onClick={() => props.onSetDefault(group.id, !group.isDefault)}
                  >
                    <Icon name="star" />
                  </Button>
                </div>
              </div>
            ),
          )}
          {groupMenu ? (
            <ContextMenu
              label={`Actions for ${groupMenu.group.name}`}
              at={groupMenu.at}
              items={[
                {
                  label: "Rename group",
                  onSelect: () => setRenaming(groupMenu.group.id),
                },
                {
                  label: "Delete group",
                  danger: true,
                  onSelect: () => setDeleting(groupMenu.group),
                },
              ]}
              onClose={() => setGroupMenu(null)}
            />
          ) : null}
          {deleting ? (
            <ConfirmDialog
              title={`Delete the group ${deleting.name}?`}
              confirmLabel="Delete group"
              danger
              onConfirm={() => {
                props.onDeleteGroup(deleting.id);
                setDeleting(null);
              }}
              onClose={() => setDeleting(null)}
            >
              <p>{groupDeleteNote(groupCount.get(deleting.id) ?? 0)}</p>
            </ConfirmDialog>
          ) : null}
        </div>
      </div>
      {tags.length > 0 ? (
        <div className="side-section" role="group" aria-labelledby="side-tags">
          <div className="side-head">
            <Icon name="tag" />
            <h2 className="side-heading" id="side-tags">
              Tags
            </h2>
          </div>
          <div className="side-filters">
            {tagList.shown.map(tagItem)}
            {tagList.pinned.length > 0 ? (
              <>
                <hr className="side-divider" />
                {tagList.pinned.map(tagItem)}
              </>
            ) : null}
            {tagList.toggle ? (
              <Button
                size="sm"
                variant="quiet"
                className="side-more"
                aria-expanded={tagsExpanded}
                onClick={(event) => {
                  tagToggle.current = event.currentTarget;
                  keepToggleInView.current = tagsExpanded;
                  setTagsExpanded(!tagsExpanded);
                }}
              >
                <Icon name="chevron" />
                {tagsExpanded ? "Show fewer" : `Show ${tagList.hidden} more`}
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function groupDeleteNote(count: number): string {
  if (count === 0) return "The group holds no profile.";
  const profiles =
    count === 1
      ? "Its 1 profile stays and has"
      : `Its ${count} profiles stay and have`;
  return `${profiles} no group after the delete. No profile is deleted.`;
}

interface SideItemProps {
  label: string;
  // Absent while the counts load.
  count?: number;
  active: boolean;
  dot?: string;
  icon?: boolean;
  // The default group for new profiles: a star stands before the count.
  isDefault?: boolean;
  // The count reads as live state when above zero, such as the running profiles.
  live?: boolean;
  onClick(): void;
}

function SideItem(props: SideItemProps) {
  const liveCount = props.live === true && (props.count ?? 0) > 0;
  return (
    <button
      type="button"
      className="side-item"
      aria-current={props.active ? "true" : undefined}
      title={props.label}
      onClick={props.onClick}
    >
      {props.dot ? <Dot color={props.dot} /> : null}
      {props.icon ? <Icon name="trash" /> : null}
      <span className="side-label">{props.label}</span>{" "}
      {props.isDefault ? (
        <span className="side-badge">
          <Icon name="star" />
          <span className="sr-only">Default</span>
        </span>
      ) : null}
      {props.count === undefined ? null : (
        <Count value={props.count} tone={liveCount ? "live" : "quiet"} />
      )}
    </button>
  );
}
