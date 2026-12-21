// The Show more state of the sidebar tag list, kept per viewer in localStorage as the sidebar
// layout is (sidebarLayout.ts). A missing or damaged value, or storage that throws, reads as
// collapsed.

import { useEffect, useState } from "react";

export const SIDEBAR_TAGS_KEY = "antidetect.sidebarTags";
export const COLLAPSED_TAG_COUNT = 20;

const viewerStorage = () => window.localStorage;

export function loadTagsExpanded(storage: () => Storage = viewerStorage): boolean {
  try {
    const saved: unknown = JSON.parse(storage().getItem(SIDEBAR_TAGS_KEY) ?? "null");
    if (typeof saved !== "object" || saved === null) return false;
    return (saved as { expanded?: unknown }).expanded === true;
  } catch {
    return false;
  }
}

export function saveTagsExpanded(expanded: boolean, storage: () => Storage = viewerStorage): boolean {
  try {
    storage().setItem(SIDEBAR_TAGS_KEY, JSON.stringify({ expanded }));
    return true;
  } catch {
    return false;
  }
}

export function useTagsExpanded(): [boolean, (expanded: boolean) => void] {
  const [expanded, setExpanded] = useState(() => loadTagsExpanded());
  useEffect(() => {
    saveTagsExpanded(expanded);
  }, [expanded]);
  return [expanded, setExpanded];
}

export interface TagListView<T> {
  shown: T[];
  // The active filter tags past the first COLLAPSED_TAG_COUNT, shown under a line while collapsed.
  pinned: T[];
  // The tags that are not in view. Zero while expanded.
  hidden: number;
  // False with COLLAPSED_TAG_COUNT tags or fewer: then no button shows.
  toggle: boolean;
}

export function tagListView<T extends { id: string }>(
  tags: T[],
  activeIds: readonly string[],
  expanded: boolean,
): TagListView<T> {
  if (tags.length <= COLLAPSED_TAG_COUNT) return { shown: tags, pinned: [], hidden: 0, toggle: false };
  if (expanded) return { shown: tags, pinned: [], hidden: 0, toggle: true };
  const rest = tags.slice(COLLAPSED_TAG_COUNT);
  const pinned = rest.filter((tag) => activeIds.includes(tag.id));
  return {
    shown: tags.slice(0, COLLAPSED_TAG_COUNT),
    pinned,
    hidden: rest.length - pinned.length,
    toggle: true,
  };
}
